import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NOTHING_ALLOWED, PROTOCOLS, RULES_AT_ONCE, faults, hasRoom, otherwiseDoing, protocolName,
  readPolicy, readRule, withRule, withoutLast, writeDefault, writeRule, writeSource,
  type Policy, type ReportedRule, type Rule,
} from '../lambda/core/firewall';

/** What the kernel actually emitted, from a live run (ADR 0355). */
const AS_REPORTED: ReportedRule[] = [
  {
    when: 'opening', at: 0, allows: true, protocol: 1, to_port: null,
    from: '10.0.2.0', from_prefix: 24,
  },
  {
    when: 'opening', at: 1, allows: true, protocol: 17, to_port: 68,
    from: null, from_prefix: null,
  },
];

const udpTo68: Rule = { does: 'allow', to: { protocol: PROTOCOLS.udp, toPort: 68 } };
const icmpHere: Rule = {
  does: 'allow',
  to: { protocol: PROTOCOLS.icmp, from: { address: [10, 0, 2, 0], prefix: 24 } },
};

test('a policy with no rules refuses everything', () => {
  // The right default and a useless machine, which is why the machine sets rules at boot.
  assert.deepEqual(NOTHING_ALLOWED, { rules: [], otherwise: 'refuse' });
});

test('a rule is written in the words somebody would type to make it', () => {
  assert.equal(writeRule(udpTo68), 'allow udp port 68');
  assert.equal(writeRule(icmpHere), 'allow icmp from 10.0.2.0/24');
  assert.equal(writeRule({ does: 'refuse', to: { protocol: PROTOCOLS.tcp, toPort: 9999 } }),
    'refuse tcp port 9999');
  assert.equal(writeDefault('refuse'), 'default refuse');
});

test('the rule that matches everything says so', () => {
  // Rather than being the short one that says nothing.
  assert.equal(writeRule({ does: 'allow', to: {} }), 'allow anything');
});

test('a protocol with no word for it is still shown, by number', () => {
  // Leaving it out would make the rule look wider than it is.
  assert.equal(writeRule({ does: 'refuse', to: { protocol: 132 } }), 'refuse protocol 132');
  assert.equal(protocolName(132), undefined);
  assert.equal(protocolName(17), 'udp');
});

test('a source is written with its prefix, and without one when it is a single host', () => {
  assert.equal(writeSource({ address: [10, 0, 2, 0], prefix: 24 }), '10.0.2.0/24');
  assert.equal(writeSource({ address: [10, 0, 2, 2], prefix: 32 }), '10.0.2.2');
  assert.equal(writeSource({ address: [0, 0, 0, 0], prefix: 0 }), '0.0.0.0/0');
});

test('nothing here evaluates a rule', async () => {
  // The machine decides. A preview answering "would this get through?" would be a second
  // implementation of the decision, in a different language from the one that runs.
  const module = await import('../lambda/core/firewall');
  const names = Object.keys(module);
  for (const suspect of ['wouldAllow', 'decide', 'says', 'judge', 'matches', 'applies']) {
    assert.ok(!names.includes(suspect), `${suspect} would be a second decision`);
  }
});

test('a rule about a port has to say which protocol', () => {
  assert.deepEqual(faults({ does: 'allow', to: { toPort: 68 } }), [
    'A rule about a port has to say which protocol, or it matches nothing.',
  ]);
  assert.deepEqual(faults(udpTo68), []);
});

test('a number outside its field is a fault', () => {
  assert.ok(faults({ does: 'allow', to: { protocol: 256 } }).length > 0);
  assert.ok(faults({ does: 'allow', to: { protocol: PROTOCOLS.udp, toPort: 70000 } }).length > 0);
  assert.ok(faults({ does: 'allow', to: { protocol: 1.5 } }).length > 0);
  assert.ok(faults({
    does: 'allow',
    to: { protocol: PROTOCOLS.icmp, from: { address: [10, 0, 2, 300], prefix: 24 } },
  }).length > 0);
  assert.ok(faults({
    does: 'allow',
    to: { protocol: PROTOCOLS.icmp, from: { address: [10, 0, 2, 0], prefix: 33 } },
  }).length > 0);
});

test('a rule goes on the end, because first match wins', () => {
  // Inserting above another rule silently changes what that other rule does.
  const one = withRule(NOTHING_ALLOWED, icmpHere);
  const two = withRule(one, udpTo68);
  assert.deepEqual(two.rules.map(writeRule), ['allow icmp from 10.0.2.0/24', 'allow udp port 68']);
});

test('adding a rule does not change the policy it was given', () => {
  const before: Policy = { rules: [icmpHere], otherwise: 'refuse' };
  withRule(before, udpTo68);
  withoutLast(before);
  otherwiseDoing(before, 'allow');
  assert.deepEqual(before.rules.map(writeRule), ['allow icmp from 10.0.2.0/24']);
  assert.equal(before.otherwise, 'refuse');
});

test('nothing sorts the rules', () => {
  // Two lists holding the same rules in different orders are different policies.
  const forwards: Policy = { rules: [icmpHere, udpTo68], otherwise: 'refuse' };
  const backwards: Policy = { rules: [udpTo68, icmpHere], otherwise: 'refuse' };
  assert.notDeepEqual(
    forwards.rules.map(writeRule),
    backwards.rules.map(writeRule),
  );
  assert.deepEqual(withRule(backwards, { does: 'refuse', to: { protocol: PROTOCOLS.tcp } })
    .rules.map(writeRule)[0], 'allow udp port 68');
});

test('a faulty rule is not added at all', () => {
  // Rather than added and marked: a rule in the list is a rule somebody believes is in force.
  const asked = withRule(NOTHING_ALLOWED, { does: 'allow', to: { toPort: 68 } });
  assert.deepEqual(asked.rules, []);
});

test('a full policy takes no more rules', () => {
  let policy = NOTHING_ALLOWED;
  for (let at = 0; at < RULES_AT_ONCE; at += 1) {
    policy = withRule(policy, { does: 'allow', to: { protocol: PROTOCOLS.udp, toPort: at } });
  }
  assert.equal(policy.rules.length, RULES_AT_ONCE);
  assert.equal(hasRoom(policy), false);
  assert.equal(withRule(policy, udpTo68).rules.length, RULES_AT_ONCE);
});

test('the last rule can be taken back off, and an empty policy survives being asked', () => {
  assert.deepEqual(withoutLast(withRule(NOTHING_ALLOWED, udpTo68)).rules, []);
  assert.deepEqual(withoutLast(NOTHING_ALLOWED).rules, []);
});

test('the default can be set either way', () => {
  assert.equal(otherwiseDoing(NOTHING_ALLOWED, 'allow').otherwise, 'allow');
  assert.equal(otherwiseDoing(otherwiseDoing(NOTHING_ALLOWED, 'allow'), 'refuse').otherwise,
    'refuse');
});

test('the rules a machine reported come back as the rules it holds', () => {
  // Byte for byte what a live Anomalous run emitted, so this test fails if either side moves.
  const policy = readPolicy(AS_REPORTED, 'opening', 'refuse');
  assert.ok(policy);
  assert.deepEqual(policy.rules.map(writeRule), [
    'allow icmp from 10.0.2.0/24',
    'allow udp port 68',
  ]);
  assert.equal(policy.otherwise, 'refuse');
});

test('a null protocol is any, and is not read as protocol zero', () => {
  // Zero is a real protocol. Reading null as zero would make a rule look narrower than it is.
  const any = readRule({
    when: 'asked', at: 0, allows: true, protocol: null, to_port: null,
    from: null, from_prefix: null,
  });
  assert.deepEqual(any, { does: 'allow', to: {} });
  assert.equal(writeRule(any!), 'allow anything');

  const zero = readRule({
    when: 'asked', at: 0, allows: true, protocol: 0, to_port: null,
    from: null, from_prefix: null,
  });
  assert.deepEqual(zero, { does: 'allow', to: { protocol: 0 } });
  assert.equal(writeRule(zero!), 'allow protocol 0');
});

test('half a clause is refused rather than read as a wider rule', () => {
  // An address with no prefix, or a prefix with no address, lost half a clause on the way here.
  for (const broken of [
    { from: '10.0.2.0', from_prefix: null },
    { from: null, from_prefix: 24 },
    { from: '10.0.2', from_prefix: 24 },
    { from: '10.0.2.0.9', from_prefix: 24 },
    { from: 'ten.0.2.0', from_prefix: 24 },
  ]) {
    assert.equal(
      readRule({ when: 'asked', at: 0, allows: true, protocol: 1, to_port: null, ...broken }),
      null,
      JSON.stringify(broken),
    );
  }
});

test('a refusing rule reads as a refusing rule', () => {
  const rule = readRule({
    when: 'asked', at: 0, allows: false, protocol: 6, to_port: 9999,
    from: null, from_prefix: null,
  });
  assert.equal(writeRule(rule!), 'refuse tcp port 9999');
});

test('one unreadable rule loses the whole policy, not just that rule', () => {
  // First match wins, so dropping rule 1 promotes rule 2 into its place. An interface showing
  // six of seven rules is lying about the seventh by omission.
  const broken: ReportedRule[] = [
    AS_REPORTED[0],
    { ...AS_REPORTED[1], from: '10.0.2', from_prefix: 24 },
  ];
  assert.equal(readPolicy(broken, 'opening', 'refuse'), null);
});

test('a gap in the numbers loses the policy', () => {
  // The numbers are the policy: a gap means a rule did not arrive, and the ones after it are no
  // longer where the machine put them.
  const gapped: ReportedRule[] = [AS_REPORTED[0], { ...AS_REPORTED[1], at: 2 }];
  assert.equal(readPolicy(gapped, 'opening', 'refuse'), null);
});

test('a reading takes only the moment it asked for', () => {
  // `opening` is what the machine started with; `asked` is what it holds now. A reader that
  // mixed them would show a policy that was never in force at either moment.
  const both: ReportedRule[] = [
    ...AS_REPORTED,
    { when: 'asked', at: 0, allows: false, protocol: 6, to_port: null, from: null, from_prefix: null },
  ];
  assert.deepEqual(
    readPolicy(both, 'asked', 'refuse')!.rules.map(writeRule),
    ['refuse tcp'],
  );
  assert.equal(readPolicy(both, 'opening', 'refuse')!.rules.length, 2);
});

test('a policy with no rules reported is an empty policy, not a missing one', () => {
  // A machine that holds no rules is a real answer, and a different one from no answer.
  assert.deepEqual(readPolicy([], 'asked', 'refuse'), { rules: [], otherwise: 'refuse' });
});

test('what the kernel tool emits is what this reads', () => {
  // THE BYTES BELOW CAME OUT OF A REAL RUN. The Anomalous kernel booted under
  // QEMU, wrote its rules to its serial port, and `xtask firewall-rules` read
  // the captured transcript; this is that command's stdout, unedited.
  //
  // The two repositories cannot test each other, so this is how the agreement
  // is held: the kernel side pins what it writes, this pins what it reads, and
  // either moving alone fails one of them. It is not the same as a harness
  // that runs both -- nothing here proves the kernel still emits this today --
  // so treat a change to this string as a reason to re-run the tool rather
  // than as a reason to edit the string.
  const fromTheKernel = '{"rules":[{"when":"asked","at":0,"allows":true,"protocol":1,"to_port":null,"from":"10.0.2.0","from_prefix":24},{"when":"asked","at":1,"allows":true,"protocol":17,"to_port":68,"from":null,"from_prefix":null}],"otherwise":"refuse","writable":false}';

  const reported = JSON.parse(fromTheKernel) as {
    rules: ReportedRule[]; otherwise: 'allow' | 'refuse'; writable: boolean;
  };
  const policy = readPolicy(reported.rules, 'asked', reported.otherwise);
  assert.ok(policy, 'the kernel\'s own output did not read');
  assert.deepEqual(policy.rules.map(writeRule), [
    'allow icmp from 10.0.2.0/24',
    'allow udp port 68',
  ]);
  assert.equal(policy.otherwise, 'refuse');
  // Half a channel, and it says so. A reader that assumed it could write would
  // offer controls that do nothing.
  assert.equal(reported.writable, false);
});
