# LAM-0007: The surface as a harness

> **Scope: universal.** Working in this build as `window.lambda`; specified for Anomalous in
> [`lambda/sdk/permission.ts`](../sdk/permission.ts) and
> [`lambda/sdk/reload.ts`](../sdk/reload.ts). See [LAM-0000](LAM-0000-scope.md).

## Anything a person can do

Anomalous treats an operating system as a harness for agents. So the question is never whether an
agent can be given a way in -- it is whether that way in is **the same one a person uses**, or a
second, lesser one bolted alongside.

It has to be the same one, for a reason that outlives any particular agent: *a parallel path is a
path that falls behind.* Every feature added to the pointer and forgotten on the other side
becomes something an agent cannot do, and the list grows quietly until the agent is a tourist in
a system it is supposed to be running.

So the harness does not wrap a subset of the surface. It reaches the same operations, through the
same validation, with the same refusals, and adds only the thing a person gets for free and a
program does not: **state as data**, rather than inferred from pixels.

Two consequences worth stating, because both were bugs before they were principles:

- An agent's change goes through the store's own dispatch, so it **lands on the undo stack like a
  person's**. The first thing anybody does after an agent rearranges their surface badly is press
  undo, and an agent whose work cannot be undone is one nobody will allow near a surface twice.
- An agent can **read back what it just did**. Inspection used to reach React state, which settles
  on its own schedule, so an agent that applied an operation and immediately looked saw the
  arrangement as it was *before* its own change. Unusable, and worse than unusable: it would have
  an agent building on a surface that does not exist.

## Why permission is not the model's job

The reflex is to make the agent refuse. Train it not to read memory, not to look at registers,
not to do anything resembling reverse engineering. **That is the wrong layer, and it fails in
both directions at once.**

It blocks the legitimate case. Somebody says "I don't know why this is going off the rails" about
their own game, on their own machine, and the useful next step is exactly to read the thing
naively, the way anybody reverse engineering it would. A model trained to flinch at the shape of
the request is useless precisely when it is most needed.

And it does not stop the illegitimate case, because a refusal trained into a model is a refusal
that can be talked out of.

Enforce it where it can actually be enforced: **at the software control level, with the context
physically present.** The system knows whose process this is, who is asking, and whether anybody
is watching. Those are facts, not judgements, and a policy made of facts does not need to be
persuaded. Which is what lets the model be *useful* on exactly the requests a guardrail would
have refused -- the ability and the restraint come from different places, so neither has to be
crippled to get the other.

On Anomalous this is what kernel-level insight is for: the agent reads registers and memory
because the kernel can establish, as a fact, that it is entitled to. That insight is for the
system, not for display; Antimatter gets a debug mode where it needs to show any of it.

### What the policy actually asks

Implemented in [`lambda/core/policy.ts`](../core/policy.ts). One model for both actors: a person
clicking and an agent calling are the same operation, asked the same question. Not a user
permission system with an agent exception bolted on -- two systems drift, and the gap between
them is where the incident happens.

The question is not how much an actor is trusted. It is **what this costs if it is wrong**, and
**whether anybody is watching**:

| Consequence | Unattended agent | Why |
| --- | --- | --- |
| `arrangement` | allowed | Visible, reversible, and refusing it would make an agent useless at its most obvious job |
| `preference` | allowed | Persists, but affects only this surface and is easily put back |
| `execute` | refused | Has effects the surface never sees |
| `outward` | refused | Has been seen by somebody else by the time it is regretted |
| `destructive` | refused | Someone would have to recreate it by hand |

`attended` carries almost all of the policy, and deliberately so. A person who can see what is
happening can stop it; an unattended agent at three in the morning cannot be stopped by anyone.
That is the difference that matters, rather than which model it is or how trusted it is.

Every decision is recorded, **including the ones that were allowed** -- a person's as well as an
agent's. A ledger of refusals only describes the things that did not happen; after something goes
wrong the useful question is what succeeded, and that has to have been written down before anyone
knew to look for it.

## When a reload fails

Hot swapping is how this system is developed and, on Anomalous, how it runs
([LAM-0006](LAM-0006-hot-swap.md)). So its failures are not a development annoyance, they are a
system condition, and they were invisible to exactly the party that most needed them.

**The failure this ends:** the transport breaks, the person sees an error overlay, and the agent
working on the same surface sees nothing at all and carries on as though its change landed. Two
parties, one system, different realities -- and the one with its hands on the keyboard is the one
that cannot tell. Every minute after that is spent building on a version that was never running.

So failures are **recorded rather than displayed**. An overlay reports to whoever is looking at
the screen; the ledger reports to whoever asks, which includes a model that was not looking
because it has no eyes. Same event, same words, both readers -- the compression principle from
[LAM-0003](LAM-0003-controls.md) applied to the one thing that had been exempt from it.

Three failures, reported by three different parties, flattened into one vocabulary:

| Outcome | Who knows | What it means |
| --- | --- | --- |
| `build-failed` | the transport | Nothing was replaced; the running code is still running |
| `threw` | the window | It loaded and then failed while drawing |
| `reloaded` | the transport | It could not be swapped in place, so the page went -- recorded because it is a loss |

`health()` answers the one question an agent must ask before believing its own last edit: **is the
running code the code that was written?**

### Recovering, not just reporting

Reporting is not enough. When code is written as you watch, the useful answer to "that version is
broken" is to put the working one back, and asking whoever just broke it to reconstruct what they
replaced is not a recovery plan.

The registry keeps the previous binding for every atom, so `revert(atom)` restores the
implementation that was running before the last swap. One step deep on purpose: a full history of
every binding is a memory leak wearing the word "undo", and the version worth returning to is
almost always the one before this. The generation still goes *up* on a revert -- it counts
bindings rather than versions -- which is what tells the error boundary that the code behind a
card is no longer the code that threw, so a reverted atom gets its fresh attempt exactly like a
new one.

### When nobody is there at all

A person at the keyboard notices a failure. An agent notices if it thinks to ask. **When neither
is present the surface sits there running old code, indefinitely, with nothing in the system that
is bothered by it.**

Antimatter already has the thing that should be bothered. The impulse loop runs while nobody is
asking it anything, and its design rule is that impulses come from *measurements, never from the
model's imagination*. A failed hot reload is exactly that kind of measurement: a fact the machine
can establish about itself, with a gradient to follow and an obvious next action. It feeds
`vigilance`, beside heat, memory pressure and a failed run -- "the machine needs attention" is
precisely the case.

Only failures are raised. A loop fed every successful swap would hear from this producer
constantly while somebody works normally, which is how a signal becomes noise and then becomes
something people switch off. The keys are stable (`lambda.reload.<outcome>`) so the same failure
arriving twice is one impulse arriving twice -- which is what lets the bus deduplicate and back
off, rather than considering the same broken build forever without noticing it is repeating
itself.

**This concept belongs in Anomalous**, and is noted here as the hook: a desktop whose interface is
generated at runtime needs something that reacts to the interface failing to load when no person
and no agent is attending. On Anomalous that is a system service rather than an application's
loop, but the shape is this one -- measurements become drives, drives decide whether anything is
worth doing, and most ticks must reach nobody.

## What is verified

Driven against the running application:

| Step | Result |
| --- | --- |
| Agent, unattended, places a card | Allowed: "arrangement changes are visible and reversible" |
| Same agent sets atom props | Refused: "an execute action and no one is watching", with a remedy |
| Same operation, attended | Allowed |
| Permission asked before validity | A refused actor is never told whether the id existed |
| Break a module's syntax | `healthy: false`, with the compiler's own message and line |
| Fix it again | `healthy: true`, surface intact, failures kept as history |

---

## The journal, and a place to look

**Scope: universal. Built.**

Everything above gives an agent control. This is the other half: giving it, and the person beside
it, the same account of what happened.

### One stream, because the question spans all of them

Every part of this keeps its own record — reloads have a ledger, permission has a ledger, notices
have a store, the lattice has a revision. Each is correct, and each is useless for the question
people actually ask, which is **"what happened just before it broke?"** The answer spans all of
them: a swap landed, an operation was refused, a card went amber, the impulse loop woke up. Four
records, four shapes, four places to look, and the ordering between them lost.

The subsystem ledgers stay, because each is the right shape for its own job. They also write to
one stream, where the only things that matter are when it happened and what it was about.

`message` is for a person skimming; `fields` is for anything filtering, counting or correlating.
Keeping the second structured is the difference between "find the slow ones" being a query and
being a regular expression someone writes at 2am.

### The console is mirrored into it, always

A frontier interface mostly breaks in ways nobody wrote a handler for, and when it does the
evidence is a `console.error` in a devtools window an agent cannot see. That is the same
asymmetry that made Vite's build failures invisible to an agent while being perfectly obvious on
screen — arriving again by a different route, which is how you know it is structural rather than
a one-off.

The original is always called, so the browser's own devtools lose nothing.

### Developer mode decides whether you are offered a way to look

Not whether the facts exist. Everything the instruments show is recorded all the time, because
recording it is cheap and reconstructing it afterwards is impossible.

A debug build would be a different program, which means the thing you inspect is not the thing
that broke. And the mode is not a gate on the agent: the instruments are reachable from the
harness whether or not it is on. An interface a person can see but an agent cannot is precisely
the asymmetry this document exists to remove.

### It is inlaid, not a window

There is no concept of a window here, and a debugger that needed one would be announcing that it
is not really part of the system.

### What it shows

The journal, filtered by source, level, subject and text; what is on each wire right now; what
code has been replaced and whether it took; every permission decision with its reason and its
remedy; and the live document. All of it is exactly what `window.lambda` returns — one record,
two readers.

An agent and the person next to it can be looking at the same five lines and mean the same thing
by them, which is the only way a conversation about a fault goes anywhere.
