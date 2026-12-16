# The impulse loop

Experimental. Off by default. `Settings → Impulse loop`, or `impulse` in `~/.config/antimatter/developer.json`.

Every turn Antimatter runs begins with a person: the renderer dispatches, a paired device does, or a
schedule fires a task somebody wrote earlier. Bot chat states the invariant outright — a mention
"arrives between steps or at the next human-started turn; they never start a turn." That rule is
load-bearing, and it is also why a model here has no continuity: it exists in bursts, each one begun
by someone else.

The impulse loop is the other thing. A heartbeat that runs while the window is closed, carries a
small amount of state forward, and may decide — under budgets, behind a flag, with each permission
granted separately — that something is worth doing or saying before anyone asks.

It is **self-initiation**, not free will. That is the claim this document will defend.

## Why not a cron job

The obvious implementation is a timer that asks a model "anything you want to do?" every thirty
seconds. It fails in one of two ways, which are the same failure: it answers "nothing" two thousand
times, or it latches onto one preoccupation and loops on it for ever.

Human thought does not collapse that way because the substrate will not allow it. Hunger, light,
fatigue, a noise outside. The inputs never stop moving, so the loop never settles. Two rules follow,
and most of the design is downstream of them:

1. **Impulses are measurements, never the model's imagination.** A model asked to invent its own
   motivations will invent them, and invented drives have no gradient — nothing in the world
   contradicts them, so nothing ever makes the loop change its mind. `src/main/vitals` already
   samples real GPU temperature, memory pressure and load from procfs; the task queue knows what
   failed; the clock knows how long the person has been gone. Those are the drives.
2. **Most beats must never reach a model.** `BEHOLDD_PARALLEL=1` means one inference slot. A loop
   that deliberates every minute does not run *beside* the person's chat, it queues *in front of*
   it, and their window appears wedged for no visible reason. The gate decides before any
   inference, and the common answer is no.

## The shape

```
producers ──▶ bus ──▶ drives ──▶ gate ──▶ [deliberation] ──▶ verdict ──▶ journal
(vitals,      (dedupe,  (decay,   (cheap,    (one model call,   (clamped to
 tasks,        refractory, feed,    no model)  no tools, no       what Settings
 clock,        backoff)   satiety)             history)          permits)
 external)
```

| File | What it owns |
| --- | --- |
| `src/api/impulse.ts` | The vocabulary, the defaults, the permission clamp, the memory hook |
| `src/main/impulse/sources.ts` | Producers: pure functions over snapshots something else already took |
| `src/main/impulse/bus.ts` | Identity, refractory periods, geometric backoff, the bounded queue |
| `src/main/impulse/drives.ts` | Decay, saturating feed, satiation, and the cheap pre-inference gate |
| `src/main/impulse/deliberation.ts` | The one prompt, and parsing a verdict out of whatever came back |
| `src/main/impulse/journal.ts` | Drives, the working set, the record, and hourly spend |
| `src/main/impulse/loop.ts` | One beat, start to finish. Every dependency injected |
| `src/main/impulse/runtime.ts` | Where it is joined to providers, the agent queue and notifications |

The bus is the part worth defending architecturally: the heartbeat's own interest is one producer
among several. That is what makes the feature people will ask for — *start X when Y finishes* — a
producer and a subscriber rather than a second mechanism bolted alongside this one. It is also why
every rule below could be written honestly: all of it is testable with no model, no GPU and no
clock.

## The five drives

| Drive | Fed by | Decay/min | Threshold | Notes |
| --- | --- | --- | --- | --- |
| `vigilance` | vitals, external | 0.25 | 0.35 | Fast: a machine condition that has gone has gone |
| `curiosity` | workspace, message | 0.12 | 0.45 | |
| `diligence` | task, self | 0.05 | 0.40 | Slowest motivator: unfinished work stays unfinished |
| `company` | clock | 0.08 | 0.60 | High bar, and only the person speaking satisfies it |
| `rest` | its own spending | 0.30 | — | The brake. Subtracted from everything else |

Feeding saturates rather than adds: an impulse of weight 0.6 pulls its drive six tenths of the way
from where it is to 1. Additive feeding was the first thing tried and it meant the loudest signal on
a busy machine was always "many things are happening".

Salience is **the loudest drive, less rest** — not the sum. Drives measure different things, and
summing them makes "a bit curious about five things" outrank one genuinely urgent reading.

`rest` deserves its own note. Without it, a loop behaves identically at one deliberation and at
nineteen and then stops dead at twenty. With it, having just thought makes thinking again less
likely, which is the shape restraint actually has.

## The gate

`shouldDeliberate` is arithmetic. Its checks are ordered by what each costs to get wrong:

1. Budget zero, or the hour spent
2. `MIN_DELIBERATION_GAP_MS` (90s) since the last thought — a floor on the loop's period, separate
   from the ceiling on its cost, because the hourly budget alone permits twenty thoughts in the same
   minute
3. Nothing on the bus — on an idle machine this is nearly every beat
4. Everything below its drive's own threshold
5. Salience under `SALIENCE_FLOOR`, which names tiredness when tiredness is the cause
6. Novelty: a bus of nothing but thrice-visited concerns is not worth a thought

A beat that stops here writes **no journal entry**, by design. At a sixty-second heartbeat a quiet
day is 1,440 beats; recording each one would push every real decision out of a 500-entry journal
within eight hours and turn the only record of the loop's judgement into a log of its pulse. The
pulse is counted in memory (`counters()`); the journal holds decisions.

## Two findings from the tests

Both were found by the loop's own test suite and both changed the mechanism rather than the test.

**An impulse the model never names is re-shown for ever.** The refractory period only engages on a
key a verdict explicitly consumes, and a model under no obligation to name anything routinely
declines to — it decides to do nothing, says so, lists nothing, and the impulse is still there
ninety seconds later. The first run produced seven deliberations about one hot GPU in twenty
minutes. So being *looked at* counts: after `MAX_CONSIDERATIONS` (2), the bus silences a key on the
model's behalf.

**A flat refractory period is not enough.** A condition that persists is re-published the moment its
silence lapses, considered twice more, silenced again — twelve deliberations an hour, for ever,
about one unchanging fact. So each silence on a key **doubles** the next, capped at 16×. The world
repeating itself while the loop does nothing about it is evidence the loop's interest was misplaced.
A condition that genuinely clears resets the escalation, so a hot afternoon does not make the loop
permanently deaf to temperature.

Measured over three simulated hours of a stuck condition: 6 beats reach a model in the first hour,
fewer in the second, fewer again in the third — less than one hour's budget for three hours of a
machine complaining.

## Permissions

Three switches, not one, because these are three decisions and only the first is cheap to undo:

- **`enabled`** — the heartbeat runs. It can only write in its own journal.
- **`mayAct`** — it may queue work on the nominated agent, up to `actsPerHour`.
- **`maySpeak`** — it may send a desktop notification, up to `speechPerHour`.

A verdict the settings forbid is **clamped downward** and both the asked-for action and the granted
one are journalled. A loop that silently discarded disallowed verdicts would be indistinguishable
from one whose model had stopped asking for anything.

Two things are not the model's to choose, and both are enforced in code rather than requested in the
prompt:

- **The agent.** A verdict that names one is refused outright, never honoured and never quietly
  redirected. A gate that could pick its own agent could pick the one whose access mode is `full`,
  which would make the permission switches decorative.
- **How long to think.** `DELIBERATION_TIMEOUT_MS` is a hard deadline, because the one thing that
  must never happen on a single-slot machine is an unattended turn holding the slot while the person
  waits to use their own application.

Speaking is a desktop notification, not a message in a conversation. The loop may get someone's
attention; it may not put words into a transcript nobody asked it to join.

## The gate model

In Settings → General → Impulse loop, choose a source and model before enabling the loop. Use a
small model at an independently running endpoint. Impulse waits if it shares the current chat
endpoint or the app has active inference work. Starting a chat cancels an unfinished gate request.
The gate asks for up to 256 output tokens, allows 30 seconds, and disables extended reasoning where
the provider supports it. It does not start or switch managed inference engines.

What is available here today:

| Option | Where | Notes |
| --- | --- | --- |
| `qwen3:8b` on FastFlowLM | NPU, `flm serve` | Installed. Runs on the XDNA2 NPU, so it does not touch the beholdd slot at all. The best fit |
| Standalone HAG (Qwen3 0.6B) | Independent service | Needs an already running endpoint separate from the app-controlled HAG source |
| Laguna-XS 2.1 | beholdd, GPU | Fine for the *act* path; as a gate it contends for the one slot |

Note what is **not** an option: Laguna on the NPU. FastFlowLM runs its own prebuilt checkpoints with
per-architecture compiled NPU kernels (`/opt/fastflowlm/share/flm/xclbins/<Model>-NPU2/`), has no
GGUF import, and its catalogue is a fixed list of 36 dense models. `Laguna-XS-2.1-Q8_0.gguf` is 33
GiB of a custom `laguna` architecture, and this box has 31 GiB of system RAM because 96 GiB is
carved out for VRAM — the NPU executes from system RAM. Three independent blockers, none of them a
configuration.

## Why the state is not a conversation

Everything measured on this machine argues against it. The prompt cache dies on compaction and
never re-warms while idle; a model stops calling tools reliably after a fold. A loop whose state is
a growing transcript therefore degrades exactly as it accumulates the history that was supposed to
make it useful.

So a deliberation is a **short turn over a stable, hand-built prefix**: drives, the working set, and
a fixed window of the journal. The cache stays warm and compaction never enters the picture. The
price is that nothing survives a turn unless it is written down deliberately, which is what
`ImpulseConcern` is for — a one-line claim with a decaying weight, a provenance trail back to the
impulse kind that raised it, and a visit count, so a reader can tell something the loop has learned
from something it keeps rediscovering.

## The memory seam

`ImpulseMemoryHook` in `src/api/impulse.ts` is specified and nothing implements it. That is
deliberate: the write-back path exists before the store does, so the store gets built against a
caller that already works.

```ts
interface ImpulseMemoryHook {
  readonly store: string;
  write(entry: ImpulseJournalEntry, concerns: ImpulseConcern[]): Promise<string | null>;
  recall?(impulses: Impulse[], limit: number): Promise<ImpulseConcern[]>;
}
```

A returned ref lands in `entry.memory`, which is in the journal schema from the first commit —
retrofitting provenance onto a journal that has run for months is how you get a memory store whose
rows cannot be traced to anything. `recall` joins one deliberation's working set and is never
written into the local one: the store stays the owner of what it remembers. That half is what makes
a growable, swappable knowledge base worth having — the loop's attention shaped by what the store
knows, not only by what the last few beats happened to see.

The loop deliberately does not depend on Pensieve for continuity today. Pensieve's write-back loop
is open: capture writes everything and consolidates none of it, and recall reads tables the writer
never fills. The local journal and working set are the stand-in, and they are the shape a store has
to be able to accept.

## The external door

`impulse:publish` over IPC, and the same call is the shape any API surface should take:

```ts
await window.electronAPI.impulse.publish({
  key: 'external.build.finished',
  summary: 'The nightly build finished',
  weight: 0.8,
});
```

It does not start a turn and cannot force one. The gate still decides, under the same budgets as
everything else, and `false` means that key is in its refractory period — the mechanism working, not
an error.

## How to tell whether it works

The claim is falsifiable, and this is the test:

1. **Cost.** An idle machine costs no inference. Asserted in the suite (60 beats, zero model calls)
   and visible as *quiet beats* in the panel.
2. **No repetition.** Interest in an unchanging condition decays geometrically. Asserted.
3. **Judgement.** Over an unattended run, read the journal entries where `deliberated: true` and
   `action: 'sleep'` — the beats where something looked worth considering and the considered answer
   was no. A loop with none of them has a gate that is not thinking. A loop with only them has
   drives that are not connected to anything.
4. **Aptness.** Of the times it spoke, how many would you have wanted? This one only the person can
   score, which is why `maySpeak` is off until they choose it.
