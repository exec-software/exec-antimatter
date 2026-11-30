# ADR 0002 — Scheduled tasks the conversation's model can create, and runs that can speak

- **Status:** accepted; implemented.
- **Date:** 2026-11-30
- **Supersedes:** nothing. Extends the task queue in `src/main/agents/tasks.ts`.

## Context

Antimatter could run work on a schedule, and Atoma could hand work to an agent. It could not do
both, and the gap was not a rough edge but a missing capability.

`NewTask.everyMinutes` had **exactly one caller in the codebase**: the Tasks panel. A schedule was
therefore something a person built in a form, never something the conversation could set up. Asked
in chat to keep an eye on a training run, the best Atoma could do was `start_agent` — which looks
once, reports into the turn, and leaves nothing behind that will look again.

Four further limits sat behind that one:

1. **One schedule shape.** `schedule` was the string `every Nm`, and `settle()` computed the next
   run as `finishedAt + N`. For a monitor that rule is correct and deliberate — a run that takes
   six minutes should not be followed at once, and two runs of one monitor must never overlap —
   but it cannot express "every weekday at 09:00". A 30-minute monitor started at 12:00 drifts to
   12:36, 13:12, 13:49, and by the next morning fires at no particular time at all.
2. **No run history.** `summary`, `error` and `carbonId` were overwritten on every run. A monitor
   that had been watching a job for three days could report its last twenty minutes and nothing
   else. Progress is a sequence; one slot cannot hold one.
3. **A run had no way to speak.** `deliverTaskResult` returns early unless `task.reply` is set, and
   scheduled tasks were created with `reply: null`. Output went to a carbon nobody had been told to
   open. Tasks in the wild carry briefs that say *"stay quiet for routine progress and notify for a
   material milestone, verified failure or real stall"* — an instruction with nothing whatsoever on
   the receiving end. The agent would faithfully decide which it was, and then have no channel.
4. **Nothing carried between runs.** Each run began with no memory of the last, so it re-read the
   same log from the top and either repeated itself or guessed at what was new.

`DIE_RESUME`-style dead constants had an analogue here too: resuming a paused schedule set
`dueAt = now + interval`, so a monitor paused for a minute waited a full interval, and a
never-run task waited an interval before its first run.

## Decision

### Schedules are structured, and drift is chosen rather than inherited

`Task.spec` is the authority; `Task.schedule` becomes a derived display label. Four kinds, in
`src/main/agents/schedule.ts`:

| kind | next run | for |
|---|---|---|
| `interval` / `completion` | N minutes after the last run ended | monitors; never overlaps, drifts |
| `interval` / `clock` | a fixed grid anchored to creation | does not drift |
| `cron` | five fields, local time | times of day, weekdays |
| `once` | a single moment, then done | one-off reminders |

`daily at 09:00` and `weekdays at 18:30` compile to cron rather than becoming their own kinds: one
evaluator with tests beats three that nearly agree. Cron is walked minute by minute rather than
computed, because local time is not a number line — a spring-forward skips an hour and an
autumn-back repeats one, and `Date` already knows the rules. Both day fields restricted matches
*either*, which is vixie cron's rule and what every pasted crontab line assumes.

A clock-anchored run that overran its slot is reported as due **now** rather than skipped: for a
monitor that fell behind, that is the honest answer.

### Per-task run history, bounded per task

`Task.runs` holds the last **50** runs, newest first. Per task, not globally, and that is why the
number can be generous: a half-hourly monitor is 48 runs a day, which held in the global
`KEEP_FINISHED = 200` list would evict every other task's record inside a week. That is the reason
history could not simply be added to what was already there.

Each run keeps its own `carbonId`, so the history is readable all the way down rather than only at
its newest row — two runs of a scheduled task were always two sessions, and now both can be opened.

### A run reports, and the report is a tool call

`report_progress` (`src/main/agents/progress.ts`) is a scheduled run's one channel to the person.
The run is expected to call it exactly once, **including to say nothing has changed**: `notable:
false` is a real answer and a quiet run is a successful one. `Task.notify` decides what happens
with it — `always`, `notable` (the default), or `never`.

Three consequences worth stating, because each is a judgement rather than a mechanism:

- **A failed run is notable whether or not it managed to say so.** A monitor whose own run broke
  has stopped monitoring, and that is the state most worth hearing about and the one that used to
  be silent. `never` still overrides it, because `never` was an instruction.
- **A run that finishes without reporting is treated as a failure.** It was told to call the tool
  once; a run that skipped it has not answered the question the schedule exists to ask. Counting
  that as success would make a monitor that quietly stopped reporting indistinguishable from one
  with nothing to report.
- **The tool bypasses the agent's own allowlist.** An allowlist narrows what an agent may *touch*,
  and reporting is not something it touches — it is how the run answers. An allowlist written for
  a reader would otherwise silence every scheduled run that agent performs, and the silence would
  look like health. In `toolPolicy` it is tier `read`: left to fall through to `danger` it would
  need an approval no unattended run can be given, and the report would be refused in exactly the
  circumstances it matters most.

### A notable run arrives three ways, none needing the conversation to be open

`deliverNotable` in `src/main/index.ts` sends a desktop notification, writes into the originating
thread's carbon, and emits `agents:notable`, which the panel keeps as an unread banner until
acknowledged. The desktop notification is transient and the carbon is a file; the banner is the
part still there when you come back.

**It deliberately does not write a message into the conversation.** Doing that from a background
run means taking a revision on a thread the person may be typing into, and a monitor that can lose
somebody's draft to report that a build is still green is not a trade worth making.

### Each run is told what the last one reported

`carryForward` in the runner appends the previous run's note, whether it was sent, and any error to
the brief, and asks for what has *changed*. Two runs is all it takes to make "has this changed?"
answerable, and the history already holds them.

### Scheduling is a tool of the conversation only

`schedule_task`, `list_schedules`, `update_schedule` and `cancel_schedule` live in
`src/main/agents/scheduling.ts` and are served on the delegation install in `delegation.ts`, so
they are offered and withheld by exactly the same rule as `start_agent`: the conversation's model
gets them, and **no agent ever does**. `delegation.withAgents` is installed only on the chat
request path, so a scheduled run cannot reach them structurally rather than by a check.

That matters more here than for subagents. A subagent that can start subagents has no bottom; a
*scheduled* run that could create scheduled runs would also outlive the turn that started it.
`allowedUnattended` excludes them as a second, independent barrier.

Creating a schedule requires a **confirmed** workspace. Unattended work writes into a directory
with nobody watching, so it must be one a person actually nominated rather than whatever the shell
was pointing at.

## What was not done, and why

- **No message injected into the chat thread.** See above: thread revisions.
- **A schedule is not pinned to the chat's current model.** The panel calls
  `agents.useSource(activeProviderId, activeModelId)` before dispatching; an Atoma-created schedule
  does not, and resolves through the agent's profile or the app default at run time. A standing job
  should not inherit whichever model a conversation happened to be pointed at weeks earlier.
- **`everyMinutes` is kept.** It still works and still means what it meant, for callers that only
  ever meant "every N minutes". `spec` takes precedence.
- **Store version 2 migrates version 1 in place.** A row with a `schedule` string and no spec has
  its spec recovered from the string. A row whose string cannot be parsed **keeps running as a
  plain task** rather than being dropped: losing somebody's monitor is worse than losing its
  schedule.

## Progress and resumption state

Implemented and tested: schedule evaluation (17 tests), store history and migration (14), the
scheduling tools (17), the progress mechanism (13), the schedule form model (9), and an end-to-end
pass through the real runner (8). Suite: 2,766 passing; the one failure is a Node version gate in
`scripts/release-linux.mjs` unrelated to this work (local Node 22.11.0 against a 22.20+ floor).

Not done, and candidates if this is taken further:

- Schedules do not survive the app being closed — they run while Antimatter is open, including in
  the tray, exactly as before. A real daemon is a separate decision.
- `notifyTo` records a thread but nothing yet lets the person reply *to* a schedule from that
  thread ("look again now", "stop telling me about this").
- A notable run cannot yet pause its own schedule, which is what a run that finds the job finished
  ought to be able to do.
