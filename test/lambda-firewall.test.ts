import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NOTHING_ALLOWED, PROTOCOLS, RULES_AT_ONCE, faults, hasRoom, otherwiseDoing, protocolName,
  withRule, withoutLast, writeDefault, writeRule, writeSource, type Policy, type Rule,
} from '../lambda/core/firewall';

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
