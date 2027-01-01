/**
 * The rules a machine accepts arrivals under.
 *
 * Scope: universal. Pure: no React, no DOM, no Node.
 *
 * Not to be confused with `core/policy.ts`, which is about who is allowed to act on this
 * surface. This is about what the machine takes off the wire, and the two share no vocabulary
 * on purpose -- a permission and a packet filter answer different questions, and one word
 * covering both is how a change to either gets made in the wrong place.
 *
 * ## This never decides anything
 *
 * There is no `wouldAllow(packet)` here, and there should not be one. The machine decides; this
 * shows and edits the rules it decides by. A preview that answered "would this get through?"
 * would be a **second implementation of the decision**, written in a different language from the
 * one that actually runs, and the day the two disagree is the day somebody trusts the wrong one.
 * The same reasoning as `core/control.ts`: a parallel path is a path that falls behind.
 *
 * So this module formats and validates. It does not evaluate, and it does not parse: the
 * machine's own reader is the only reader of the rule language, and what goes to it goes as
 * words for it to read.
 *
 * ## The order is part of the meaning
 *
 * First match wins, so a rule list is not a set. Two lists holding the same rules in different
 * orders are different policies, and an interface that sorts them for tidiness has changed what
 * the machine does. Nothing here sorts.
 */

/** What a rule does with what it matches. */
export type Verdict = 'allow' | 'refuse';

/** The protocols the rule language has words for. */
export const PROTOCOLS = { icmp: 1, tcp: 6, udp: 17 } as const;

export type ProtocolName = keyof typeof PROTOCOLS;

/** A source, as an address and how much of it to compare. */
export type Source = {
  /** Four octets, most significant first. */
  address: [number, number, number, number];
  /** How many leading bits are compared. 0 matches every sender; 32 is one host. */
  prefix: number;
};

/**
 * What a rule matches.
 *
 * Every field is optional and absent means **any**, which is not the same as a zero: there is no
 * spare value in a protocol or port field, so a zero standing for "any" would be a rule about
 * whatever number got picked.
 */
export type Match = {
  protocol?: number;
  toPort?: number;
  from?: Source;
};

export type Rule = { does: Verdict; to: Match };

/** A whole policy: rules in order, and what happens to what none of them match. */
export type Policy = {
  rules: Rule[];
  otherwise: Verdict;
};

/** How many rules a machine has room for. */
export const RULES_AT_ONCE = 8;

/** A policy with no rules refuses everything. That is the right default and a useless machine. */
export const NOTHING_ALLOWED: Policy = { rules: [], otherwise: 'refuse' };

/** The name for a protocol number, or undefined where there is no word for it. */
export function protocolName(number: number): ProtocolName | undefined {
  return (Object.keys(PROTOCOLS) as ProtocolName[]).find((name) => PROTOCOLS[name] === number);
}

/** `10.0.2.0/24`, or `10.0.2.2` where the prefix covers the whole address. */
export function writeSource(from: Source): string {
  const address = from.address.join('.');
  return from.prefix === 32 ? address : `${address}/${from.prefix}`;
}

/**
 * A rule in the machine's own words -- the line somebody would type to make it.
 *
 * One vocabulary for the interface and the command line. A pane that showed a rule one way and
 * took it another would be teaching two languages for one thing.
 */
export function writeRule(rule: Rule): string {
  const said: string[] = [rule.does];
  const { protocol, toPort, from } = rule.to;
  if (protocol !== undefined) {
    // A protocol with no word for it is still shown, by number. Leaving it out would make the
    // rule look wider than it is.
    said.push(protocolName(protocol) ?? `protocol ${protocol}`);
  }
  if (toPort !== undefined) said.push(`port ${toPort}`);
  if (from !== undefined) said.push(`from ${writeSource(from)}`);
  // Spelled out, because a rule that matches everything should say so rather than being the
  // short one that says nothing.
  if (said.length === 1) said.push('anything');
  return said.join(' ');
}

/** What no rule matched, in the same words. */
export function writeDefault(otherwise: Verdict): string {
  return `default ${otherwise}`;
}

/**
 * What is wrong with a rule, as sentences, or an empty list.
 *
 * Checked here as well as by the machine, and the machine's answer is the one that counts. This
 * exists so somebody is told before they send it, not so the machine can stop checking.
 */
export function faults(rule: Rule): string[] {
  const wrong: string[] = [];
  const { protocol, toPort, from } = rule.to;

  if (protocol !== undefined && (!Number.isInteger(protocol) || protocol < 0 || protocol > 255)) {
    wrong.push('A protocol is a number from 0 to 255.');
  }
  if (toPort !== undefined && (!Number.isInteger(toPort) || toPort < 0 || toPort > 65535)) {
    wrong.push('A port is a number from 0 to 65535.');
  }
  if (from !== undefined) {
    if (from.address.length !== 4 || from.address.some(
      (octet) => !Number.isInteger(octet) || octet < 0 || octet > 255,
    )) {
      wrong.push('An address is four numbers from 0 to 255.');
    }
    if (!Number.isInteger(from.prefix) || from.prefix < 0 || from.prefix > 32) {
      wrong.push('A prefix covers from 0 to 32 bits.');
    }
  }
  // A rule naming a port but no protocol never matches anything: a port belongs to a protocol
  // that has them, and the machine will not guess which.
  if (toPort !== undefined && protocol === undefined) {
    wrong.push('A rule about a port has to say which protocol, or it matches nothing.');
  }
  return wrong;
}

/** Whether another rule would fit. */
export function hasRoom(policy: Policy): boolean {
  return policy.rules.length < RULES_AT_ONCE;
}

/**
 * The same policy with a rule on the end, or unchanged when it does not fit or is faulty.
 *
 * Added at the end rather than anywhere, because first match wins: inserting a rule above
 * another silently changes what that other rule does, and an interface should not do that
 * without being asked to.
 */
export function withRule(policy: Policy, rule: Rule): Policy {
  if (!hasRoom(policy) || faults(rule).length > 0) return policy;
  return { ...policy, rules: [...policy.rules, rule] };
}

/** The same policy without its last rule. */
export function withoutLast(policy: Policy): Policy {
  if (policy.rules.length === 0) return policy;
  return { ...policy, rules: policy.rules.slice(0, -1) };
}

/** The same policy, with a different answer for what no rule matches. */
export function otherwiseDoing(policy: Policy, otherwise: Verdict): Policy {
  return { ...policy, otherwise };
}

/**
 * One rule, as a machine reports it.
 *
 * The shape the Anomalous kernel emits (ADR 0355), one flat record per rule. `null` is **any**:
 * not a zero, because there is no spare value in a protocol or a port, and not an absent field,
 * because an absent field cannot be told from one a writer forgot.
 */
export type ReportedRule = {
  when: 'opening' | 'asked';
  at: number;
  allows: boolean;
  protocol: number | null;
  to_port: number | null;
  from: string | null;
  from_prefix: number | null;
};

/**
 * A reported rule as a rule, or null where the report does not make sense.
 *
 * Reading an address literal is not reading the rule language: `10.0.2.0` is four numbers with
 * dots between them and means one thing everywhere. The rule language -- `allow udp port 68` --
 * has exactly one reader and it is the machine's.
 *
 * Returns null rather than a partial rule. Half of a firewall rule is not a weaker version of
 * it; a rule with a clause missing is a **different rule**, usually a wider one, and showing one
 * would be the failure this whole module is arranged to avoid.
 */
export function readRule(reported: ReportedRule): Rule | null {
  const to: Match = {};

  if (reported.protocol !== null) {
    if (!Number.isInteger(reported.protocol)) return null;
    to.protocol = reported.protocol;
  }
  if (reported.to_port !== null) {
    if (!Number.isInteger(reported.to_port)) return null;
    to.toPort = reported.to_port;
  }
  // Both or neither. An address with no prefix, or a prefix with no address, is a report that
  // lost half of a clause on the way here.
  if ((reported.from === null) !== (reported.from_prefix === null)) return null;
  if (reported.from !== null && reported.from_prefix !== null) {
    const octets = reported.from.split('.').map(Number);
    if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet))) return null;
    to.from = {
      address: [octets[0], octets[1], octets[2], octets[3]],
      prefix: reported.from_prefix,
    };
  }

  const rule: Rule = { does: reported.allows ? 'allow' : 'refuse', to };
  // The machine's own checks are the ones that count, but a report this side cannot make sense
  // of is not something to show.
  return faults(rule).length === 0 ? rule : null;
}

/**
 * Rules reported at one moment, in the order their numbers give, or null if any was unreadable.
 *
 * All or nothing, and on purpose. A policy missing a rule is a different policy -- first match
 * wins, so dropping rule 1 promotes rule 2 into its place -- and **an interface showing six of
 * seven rules is lying about the seventh by omission.**
 */
export function readPolicy(
  reported: ReportedRule[],
  when: 'opening' | 'asked',
  otherwise: Verdict,
): Policy | null {
  const mine = reported.filter((one) => one.when === when).sort((a, b) => a.at - b.at);
  // The numbers are the policy: a gap means a rule did not arrive, and the ones after it are no
  // longer where the machine put them.
  if (mine.some((one, at) => one.at !== at)) return null;

  const rules: Rule[] = [];
  for (const one of mine) {
    const rule = readRule(one);
    if (!rule) return null;
    rules.push(rule);
  }
  return { rules, otherwise };
}

/**
 * What a machine has to tell us before any of this can be shown.
 *
 * Written down as a type because there is no machine on the other end of it yet. A pane with no
 * source shows nothing and says so; it does not show an example policy, because an example
 * policy on a settings page reads as the policy in force.
 */
export type FirewallSource = {
  /**
   * The rules as the machine reported them, and what it does with what none of them match.
   *
   * Reported rather than read: the reading happens here, not in whatever carries them, so a
   * report this side cannot make sense of shows as unreadable instead of as a policy. A carrier
   * that handed over a finished `Policy` would be doing the one job this module exists to do,
   * and doing it somewhere nothing tests.
   */
  read(): Promise<{ rules: ReportedRule[]; otherwise: Verdict; writable: boolean } | null>;
  /**
   * Send a line in the machine's own words. Resolves to what it said back.
   *
   * Only called where the reading said `writable`. Today's carrier reads a captured transcript
   * and there is no way back in, so it says `false` -- and a reader that offered controls anyway
   * would be worse than one that offered none: a control that looks live and does nothing
   * teaches somebody that they have changed a firewall when they have not.
   */
  say(line: string): Promise<string>;
};
