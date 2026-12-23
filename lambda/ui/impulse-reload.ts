/**
 * Telling the application when the code it is running is not the code that was written.
 *
 * Scope: application here, system on Anomalous. The gap this closes: a reload fails, and whether
 * anything happens depends entirely on somebody being there to see it. A person at the keyboard
 * notices. An agent only notices if it thinks to ask. And when neither is present -- the person
 * stepped away, the agent is not connected -- the surface sits there running old code,
 * indefinitely, with nothing in the system that is bothered by that.
 *
 * Antimatter already has the thing that should be bothered by it. The impulse loop runs while
 * nobody is asking it anything, and its design rule is that impulses come from **measurements,
 * never from the model's imagination** (`src/api/impulse.ts`). A failed hot reload is exactly
 * that kind of measurement: a fact the machine can establish about itself, with a gradient to
 * follow and an obvious next action. It feeds `vigilance`, beside heat, memory pressure and a
 * failed run, which is where it belongs -- "the machine needs attention" is precisely the case.
 *
 * The keys are stable (`lambda.reload.<outcome>`), so the same failure arriving twice is one
 * impulse arriving twice rather than two impulses. That is what lets the bus deduplicate it and
 * back off, and a producer that minted a fresh key per tick -- by putting a timestamp in it --
 * would defeat both and have the loop consider the same broken build forever without ever
 * noticing it was repeating itself.
 */
import { type ReloadEvent, subscribeReloads, reloads } from './reloads';

type Publisher = (input: {
  kind: string;
  key: string;
  summary: string;
  weight?: number;
  detail?: Record<string, string | number | boolean | null>;
}) => unknown;

/**
 * How loud each outcome is.
 *
 * A build failure is the loudest because it is unambiguous and nothing is running that should
 * be. A full reload is quiet: the surface recovered on its own, and the only loss was whatever
 * was in memory -- worth noticing, not worth waking anybody for.
 */
const WEIGHT: Record<ReloadEvent['outcome'], number> = {
  'build-failed': 0.85,
  threw: 0.7,
  reloaded: 0.25,
  swapped: 0,
};

function describe(event: ReloadEvent): string {
  if (event.outcome === 'build-failed') {
    return `The last change to ${event.subject} did not build, so the surface is still running the previous code. ${event.because ?? ''}`.trim();
  }
  if (event.outcome === 'threw') {
    return `Code loaded into ${event.subject} and then failed while drawing: ${event.because ?? 'no message'}.`;
  }
  return `${event.subject} could not be swapped in place, so the page was reloaded and whatever it held is gone.`;
}

/**
 * Watch the reload ledger and raise anything that went wrong.
 *
 * Only failures are published. A loop fed every successful swap would hear from this producer
 * constantly while somebody works normally, which is how a signal becomes noise and then becomes
 * something people switch off.
 */
export function reportReloadsToImpulse(publish: Publisher | undefined): () => void {
  if (!publish) return () => {};
  let seen = reloads().length;

  return subscribeReloads(() => {
    const ledger = reloads();
    const fresh = ledger.slice(seen);
    seen = ledger.length;
    for (const event of fresh) {
      if (event.outcome === 'swapped') continue;
      try {
        publish({
          kind: 'vitals',
          key: `lambda.reload.${event.outcome}`,
          summary: describe(event),
          weight: WEIGHT[event.outcome],
          detail: {
            subject: event.subject,
            outcome: event.outcome,
            because: event.because ?? null,
          },
        });
      } catch {
        // The loop not hearing about this must never be the reason the surface stops working.
      }
    }
  });
}
