/**
 * What this machine accepts off the wire, shown where the other machine settings are.
 *
 * Scope: desktop.
 *
 * ## There is no machine on the other end of this yet
 *
 * The rules this shows live in the Anomalous kernel, and nothing carries them here: the kernel
 * reports how many rules are in force but not what they are, and no channel joins the two. So
 * with no source attached this shows **nothing, and says why**.
 *
 * It does not show an example policy. An example policy on a settings page reads as the policy
 * in force, and the one thing worse than not knowing what a firewall is doing is being told
 * confidently and wrongly. `BackgroundSettings` already sets this precedent for a feature whose
 * backing is absent, and the reasoning is the same here with more at stake.
 *
 * ## It shows and edits; it never decides
 *
 * Every change is sent as a line in the machine's own words, for the machine's own reader, and
 * what comes back is what the machine said. There is no preview of whether a packet would get
 * through, because that answer belongs to the one thing that actually answers it -- see the note
 * at the top of `core/firewall.ts`.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  PROTOCOLS, hasRoom, readPolicy, writeDefault, writeRule,
  type FirewallSource, type Policy, type ProtocolName, type Rule,
} from '../core/firewall';

/** Attached when something can answer for a machine. Nothing does yet. */
export function firewallSource(): FirewallSource | null {
  const offered = (globalThis as { lambdaFirewall?: FirewallSource }).lambdaFirewall;
  return offered ?? null;
}

function Line({ at, rule }: { at: number; rule: Rule }) {
  const refuses = rule.does === 'refuse';
  return (
    <li className="flex gap-2 py-0.5">
      <span className="w-4 shrink-0 text-right text-[10px] lam-dim">{at}</span>
      <span
        className="lam-ink"
        style={refuses ? { color: 'rgb(var(--lam-accent))' } : undefined}
      >
        {writeRule(rule)}
      </span>
    </li>
  );
}

export function FirewallSettings() {
  const source = firewallSource();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [writable, setWritable] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const [said, setSaid] = useState('');
  const [failure, setFailure] = useState('');

  const reread = useCallback(async () => {
    if (!source) return;
    try {
      const reported = await source.read();
      // `asked`, not `opening`: what the machine holds now, rather than what it started with. A
      // settings page showing the opening policy would be showing history as if it were state.
      const read = reported ? readPolicy(reported.rules, 'asked', reported.otherwise) : null;
      // A report that could not be read is NOT an empty policy. Showing no rules there would
      // read as "nothing is allowed", which is the most reassuring thing a broken firewall
      // display could say and among the least likely to be true.
      setUnreadable(reported !== null && read === null);
      setWritable(reported?.writable ?? false);
      setPolicy(read);
    } catch (why) {
      setFailure(why instanceof Error ? why.message : 'The machine did not answer.');
    }
  }, [source]);

  useEffect(() => {
    void reread();
  }, [reread]);

  // Say it, then read the policy back rather than editing the copy on screen. What is shown is
  // what the machine holds; a copy kept in step by hand is a copy that falls out of step, and a
  // firewall is the worst place to be looking at a stale one.
  const say = async (line: string) => {
    if (!source) return;
    // Belt and braces. Every control that calls this already lives behind `writable`, and a gate
    // in one place is a gate somebody later forgets -- the cost of asking twice is one
    // comparison, and the cost of missing it once is a change nobody made taking effect, or
    // appearing to.
    if (!writable) return;
    setFailure('');
    try {
      setSaid(await source.say(line));
    } catch (why) {
      setFailure(why instanceof Error ? why.message : 'The machine did not take that.');
    }
    await reread();
  };

  if (!source) {
    return (
      <p className="py-1 text-[10px] lam-dim">
        No machine is answering. The rules live in the kernel and nothing carries them here yet,
        so this would be guessing &mdash; and a firewall that reports confidently and wrongly is
        worse than one that says nothing.
      </p>
    );
  }

  if (unreadable) {
    return (
      <p role="alert" className="py-1 text-[10px]" style={{ color: 'rgb(var(--lam-accent))' }}>
        The machine answered and the answer did not make sense. Showing no rules here would read
        as &ldquo;nothing is allowed&rdquo;, which is the most reassuring thing a broken firewall
        display could say and among the least likely to be true.
      </p>
    );
  }

  if (!policy) {
    return <p className="py-1 text-[10px] lam-dim">Asking the machine&hellip;</p>;
  }

  const add = (does: Rule['does'], protocol: ProtocolName, toPort?: number) =>
    void say(writeRule({ does, to: { protocol: PROTOCOLS[protocol], toPort } }));

  return (
    <div>
      <ol className="mb-2 list-none p-0 text-[12px]">
        {policy.rules.map((rule, at) => (
          <Line key={`${at}-${writeRule(rule)}`} at={at} rule={rule} />
        ))}
        {policy.rules.length === 0 && (
          <li className="py-0.5 text-[10px] lam-dim">
            No rules. Everything that arrives falls to the default.
          </li>
        )}
      </ol>

      <p className="mb-2 text-[10px] lam-dim">
        First match wins, counting from 0. {policy.rules.length} of 8 rules.
      </p>

      <p className="mb-1 text-[9px] uppercase lam-dim" style={{ letterSpacing: '0.16em' }}>
        What no rule matches
      </p>
      {writable ? (
        <div className="mb-3 flex gap-3 text-[12px]">
          {(['refuse', 'allow'] as const).map((which) => (
            <button
              key={which}
              type="button"
              aria-pressed={policy.otherwise === which}
              onClick={() => void say(writeDefault(which))}
              className="border-0 py-1 hover:text-[rgb(var(--lam-accent))]"
              style={policy.otherwise === which ? { color: 'rgb(var(--lam-accent))' } : undefined}
            >
              {which}
            </button>
          ))}
        </div>
      ) : (
        <p className="mb-3 text-[12px] lam-ink">{policy.otherwise}</p>
      )}
      {policy.otherwise === 'allow' && (
        <p className="mb-3 text-[10px]" style={{ color: 'rgb(var(--lam-accent))' }}>
          Anything no rule mentions is accepted. It does not make a protocol work that nothing
          here handles &mdash; that is a separate question the machine asks after this one
          &mdash; but it does mean a packet arrives because nothing objected.
        </p>
      )}

      {/* The controls exist only where they work. A control that looks live and does
          nothing teaches somebody they have changed a firewall when they have not. */}
      {writable ? (
        <>
        <p className="mb-1 text-[9px] uppercase lam-dim" style={{ letterSpacing: '0.16em' }}>
          Add
        </p>
        <div className="flex flex-wrap gap-3 text-[12px]">
          <button
            type="button"
            disabled={!hasRoom(policy)}
            onClick={() => add('allow', 'icmp')}
            className="border-0 py-1 hover:text-[rgb(var(--lam-accent))] disabled:opacity-40"
          >
            allow icmp
          </button>
          <button
            type="button"
            disabled={!hasRoom(policy)}
            onClick={() => add('refuse', 'tcp')}
            className="border-0 py-1 hover:text-[rgb(var(--lam-accent))] disabled:opacity-40"
          >
            refuse tcp
          </button>
          <button
            type="button"
            disabled={policy.rules.length === 0}
            onClick={() => void say('forget')}
            className="border-0 py-1 hover:text-[rgb(var(--lam-accent))] disabled:opacity-40"
          >
            forget the last
          </button>
        </div>
        {!hasRoom(policy) && (
          <p className="mt-1 text-[10px] lam-dim">
            Full. A machine holds eight rules, and it refuses a ninth rather than dropping one.
          </p>
        )}
        </>
      ) : (
        <p className="mt-2 text-[10px] lam-dim">
          Read only. What carries these rules here reads a machine&rsquo;s own record of them and
          has no way back in, so there is nothing to change them with &mdash; and a control that
          looked live and did nothing would be worse than none.
        </p>
      )}

      {/* What the machine said, in its words rather than ours. */}
      {said && <p className="mt-2 text-[10px] lam-dim">{said}</p>}
      {failure && (
        <p role="alert" className="mt-1 text-[10px]" style={{ color: 'rgb(var(--lam-accent))' }}>
          {failure}
        </p>
      )}
    </div>
  );
}
