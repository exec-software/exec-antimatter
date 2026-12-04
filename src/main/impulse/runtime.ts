import { randomUUID } from 'node:crypto';
import type { ImpulseDecision, ImpulseLoopState, ImpulseMemoryHook, ImpulseSettings } from '../../api/impulse';
import type { Task } from '../agents/types';
import type { ProviderChoice } from '../agents/runner';
import type { VitalsSnapshot } from '../vitals/types';
import type { ImpulseInput } from './bus';
import { composeDeliberation } from './deliberation';
import * as journal from './journal';
import { ImpulseLoop, type ImpulseActResult } from './loop';
import { clockImpulses, taskImpulses, vitalsImpulses } from './sources';

/**
 * Where the loop is joined to the rest of the application.
 *
 * Kept in its own file, and taking everything as a function, for the reason the loop itself does:
 * `src/main/index.ts` is six and a half thousand lines, and a feature wired directly into it is a
 * feature that can only be tested by launching Electron. The seam is here, the policy is here,
 * and index.ts passes in the four or five things this needs from the running application.
 *
 * Two decisions in this file are not the model's to make, and both are enforced here rather than
 * asked for in the prompt. The gate cannot choose which agent its work goes to — it names a task,
 * and the task goes to the one agent the person nominated in Settings, or nowhere. And it cannot
 * choose how long to think for: the deliberation is given a hard deadline, because the one thing
 * that must never happen on a machine with a single inference slot is an unattended turn holding
 * that slot indefinitely while the person waits to use their own application.
 */

/** Only an already running, explicitly selected gate gets this background budget. */
export const DELIBERATION_TIMEOUT_MS = 30_000;

/** Enough for a decision and a reason. A gate that needs more than this is not a gate. */
export const DELIBERATION_MAX_TOKENS = 256;

type GateChoice = Pick<ProviderChoice, 'provider' | 'providerId' | 'model' | 'maxOutputTokens'>;

export interface ImpulseRuntimeDeps {
  settings(): ImpulseSettings;
  resolveProvider(providerId: string, model: string): GateChoice | null;
  deferred(providerId: string, model: string): string | null;
  /**
   * The latest machine reading, or null where the sampler cannot answer.
   *
   * Async because the sampler is: it reads procfs and, every couple of seconds, the thermal
   * sensors. It also caches, so a heartbeat asking once a minute is a cache miss doing real work
   * — about twelve milliseconds on this machine, which is the entire cost of a quiet tick.
   */
  vitals(): Promise<VitalsSnapshot | null> | VitalsSnapshot | null;
  tasks(): readonly Task[];
  /** Queues agent work. Returns the task id. */
  queueTask(input: { agentId: string; title: string; prompt: string }): { id: string };
  /** Whether an agent by that id exists, so a verdict naming a missing one is refused clearly. */
  agentExists(agentId: string): boolean;
  /** Delivers an unprompted message to the person. */
  speak(message: string): Promise<void>;
  /** A knowledge store, when one is wired. Nothing implements this yet. */
  memory?(): ImpulseMemoryHook | null;
  onChange(state: ImpulseLoopState): void;
}

/**
 * Asks the gate model for a decision.
 *
 * One call, no tools, no history. The reply is whatever the model said; the parsing and the
 * clamping happen in `deliberation.ts`, and a reply that contains no decision is a `sleep` rather
 * than an error — a gate whose model is having a bad day should fall silent, not fail loudly.
 */
async function askGate(
  deps: ImpulseRuntimeDeps,
  settings: ImpulseSettings,
  request: Parameters<typeof composeDeliberation>[0],
  signal: AbortSignal
): Promise<{ reply: string; tokens?: number }> {
  if (!settings.gateProvider || !settings.gateModel) throw new Error('Choose an Impulse source and model in Settings.');
  const choice = deps.resolveProvider(settings.gateProvider, settings.gateModel);
  if (!choice) {
    throw new Error(
      settings.gateModel
        ? `The impulse gate model "${settings.gateModel}" is not available.`
        : 'No model is configured for the impulse gate.'
    );
  }

  const { system, user } = composeDeliberation(request);
  let streamed = '';
  const result = await choice.provider.stream(
    {
      messages: [
        { id: `impulse-system-${randomUUID()}`, role: 'system', content: system },
        { id: `impulse-user-${randomUUID()}`, role: 'user', content: user },
      ],
      model: choice.model,
      providerId: choice.providerId,
      // No tools at all. The gate decides; acting is the agent queue's job, under the person's
      // permissions, in a workspace somebody nominated — not something a gate does inline.
      useTools: false,
      maxTokens: Math.min(DELIBERATION_MAX_TOKENS, choice.maxOutputTokens || DELIBERATION_MAX_TOKENS),
      thinkingLevel: 'off',
      temperature: 0.4,
    },
    (data) => {
      streamed = data.content;
    },
    undefined,
    AbortSignal.any([signal, AbortSignal.timeout(DELIBERATION_TIMEOUT_MS)])
  );

  const tokens =
    result.metrics?.completionTokens !== undefined || result.metrics?.promptTokens !== undefined
      ? (result.metrics.promptTokens ?? 0) + (result.metrics.completionTokens ?? 0)
      : undefined;
  return { reply: result.content || streamed, ...(tokens !== undefined ? { tokens } : {}) };
}

/**
 * Dispatches an `act` verdict, or says why it could not.
 *
 * The agent is the person's choice and never the model's. A verdict that names an agent is
 * refused outright rather than honoured or quietly redirected: a gate that could pick its own
 * agent could pick the one whose access mode is `full`, which would make the two permission
 * switches in Settings decorative.
 */
async function dispatch(
  deps: ImpulseRuntimeDeps,
  decision: ImpulseDecision,
  settings: ImpulseSettings
): Promise<ImpulseActResult> {
  const agentId = settings.actAgentId;
  if (!agentId) return { taskId: null, refused: 'no agent is nominated for impulse work' };
  if (decision.agentId && decision.agentId !== agentId) {
    return { taskId: null, refused: `a verdict may not choose its own agent (asked for "${decision.agentId}")` };
  }
  if (!deps.agentExists(agentId)) return { taskId: null, refused: `there is no agent "${agentId}"` };
  if (!decision.prompt) return { taskId: null, refused: 'the verdict carried no task' };

  const task = deps.queueTask({
    agentId,
    title: decision.title ?? 'Impulse work',
    prompt: decision.prompt,
  });
  return { taskId: task.id };
}

export function createImpulseLoop(deps: ImpulseRuntimeDeps): ImpulseLoop {
  return new ImpulseLoop({
    settings: () => deps.settings(),
    deferred: () => {
      const { gateProvider, gateModel } = deps.settings();
      return gateProvider && gateModel
        ? deps.deferred(gateProvider, gateModel)
        : 'Choose an Impulse source and model in Settings.';
    },
    sense: async (now) => {
      const impulses: ImpulseInput[] = [];
      const snapshot = await deps.vitals();
      if (snapshot) impulses.push(...vitalsImpulses(snapshot));
      impulses.push(...taskImpulses(deps.tasks(), now));
      impulses.push(...clockImpulses(now, journal.lastContactAt()));
      return impulses;
    },
    deliberate: (request, signal) => askGate(deps, deps.settings(), request, signal),
    act: (decision, settings) => dispatch(deps, decision, settings),
    speak: async (decision) => {
      if (!decision.message) throw new Error('There was nothing to say.');
      await deps.speak(decision.message);
    },
    ...(deps.memory ? { memory: () => deps.memory?.() ?? null } : {}),
    onChange: (state) => deps.onChange(state),
    log: (message, error) => {
      if (error) console.error(`[impulse] ${message}`, error);
      else console.log(`[impulse] ${message}`);
    },
  });
}
