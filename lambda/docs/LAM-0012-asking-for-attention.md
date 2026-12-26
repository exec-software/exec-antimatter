# LAM-0012 — Asking for attention, and the way back

> **Scope: universal.** How something that is not the person says that it needs looking at, what
> it may do to get it, and how a glance costs nothing. See
> [LAM-0000](LAM-0000-scope.md).

## What this is about

Two things arrived together because they turned out to be the same thing twice.

The first is a **home key**: something full screen, one press, the desktop comes back with the
loose cards where they were; press again and you are returned. The second is an **agent pulling
the view back** — reports animating on the desktop, the person full screen in something else,
something flags, the surface comes back so they can see it, and then goes away again.

Both are a round trip. Set the stage aside, put it back. One mechanism with two callers rather
than two implementations that drift, which is [LAM-0003](LAM-0003-controls.md) applied to
behaviour instead of to a control.

## Why the stage needed anywhere to be set aside

Full screen was built as a view of the page rather than a change to it: a staged card keeps its
place and its size, so leaving the stage needs nothing remembered. That is true and it is why
`unstage-molecule` is one clean operation.

What it did not give you is a way *back*. Leaving is a one-way door — the stage becomes null and
what was on it is gone from the surface's knowledge. Fine for "leave full screen", which is what
somebody asks for when they are finished. Not fine for a glance. **A glance that costs you your
place is not a glance**, and somebody who has to re-find and re-stage their work after looking at
their desktop for two seconds will stop looking at their desktop.

So the held stage lives in `ui/homecoming`, outside the document, for the same reason notices do:
the lattice is something somebody saved and may share, and *what I had full screen before I
glanced* is a fact about the last four seconds. In the document it would be saved with the view,
return when the view is reopened, and give the undo stack an opinion about a glance. For the same
reason both legs go through `dispatchQuietly` — undo has to mean "undo what I changed", not "undo
what I looked at".

## The escalations

`core/attention` has always separated **how bad** a thing is from **how hard it should fight**,
because tying those together is how everything important ends up stealing focus and then how
people learn to ignore the important things. Four escalations now:

| | what it does | moves the view |
|---|---|---|
| `quiet` | colours the card | no |
| `flash` | colours it and pulses | no |
| `stage` | puts that card full screen | yes |
| `recall` | sets full screen aside, shows the desktop, comes back | yes |

`recall` is the new one and the more useful of the two that move the view, because of where the
work is. An agent reporting on something long-running has its cards on the desktop. `stage` would
put *the notice's card* over everything, which answers the wrong question — what the person needs
is the desktop they already had, with the reports on it in the context they were built in.

It ends by itself. Acknowledging the notice ends it, and so does the notice expiring, which is one
rule covering both rather than a timer plus a special case. That is also why a recall always shows
its toast even when its card is on the page, breaking the otherwise firm rule that a notice about
something on the page belongs on that thing: the view just moved under somebody and owes them a
sentence, and dismissing the toast *is* the way back.

### An aside on finding dead capabilities

`stage` had been declared since the attention model was written. The type documented it, the
journal recorded it, and **nothing anywhere acted on it**. It was wired at the same time as
`recall`, which is the seventh time in this line of work that something has turned out to be
declared, enabled, tested and unreachable. The lesson keeps being the same: grep for a
capability's own name before trusting that it exists.

## Interruption is its own consequence

The permission model had five consequences, measuring one thing: **what a change costs to put
back**. Arrangement and preference are cheap and allowed unattended; execute, outward and
destructive are not.

An interruption fits none of them, and bending one to fit would have been the whole mistake. It
is undoable, local and instantly visible, which is `arrangement` word for word, and it runs no
code — so by the letter of the taxonomy an unattended agent could seize somebody's screen as
freely as it moves a card.

So there is a sixth, `interrupt`, and it is the first that is not about damage:

> It costs nothing to put back and takes something that cannot be returned, which is the person's
> place in their own work.

Not allowed unattended. Not because an agent is untrusted, but because an agent judging its own
news important enough to move somebody's screen is the one actor with no way to know whether this
is the fourth time this minute — and the cost of being wrong lands on every *later* interruption
rather than on this one.

Three consequences follow from that:

- **It is turned down, not refused.** An overreaching program still says its piece; the notice
  still colours its card, counts in the bell and enters the journal, and only the part that would
  have moved the view is dropped. A refusal would silence a program about the thing it was
  reporting, which is rarely what was wrong with the request.
- **`grant` is the pressure valve.** An agent watching something that genuinely cannot wait is
  exactly what a person would grant this to, on purpose, for a while. That is the difference
  between a permission and an assumption.
- **The return is still `arrangement`.** Deliberately lighter than the pull, because the
  interruption is the part that deserves scepticism. Classified any heavier, an agent granted the
  right to interrupt could pull somebody to their desktop and then be refused the way back, which
  is a worse place to leave them than where they started.

## The seam

The gate lives on the actor-bound harness, which is the only path that knows who is asking. It
was not there at first, and the shape of that miss is worth recording: `notice` sat on the harness
ungoverned, `as(actor)` bound only `apply`, and `BoundHarness` did not mention notices at all — so
a governed route could have existed and **nothing could have found it**, while the source read as
though permission was mandatory. The method is declared on the type for that reason, not only
implemented.

## The notification section

Dismissing a notice takes it off the cards and out of the corner, because the condition stopped
being worth interrupting over. It does not mean the condition never existed, and people dismiss at
speed.

So there is a section, and it is **a lens on the journal rather than a second store** — every
notice already goes into the ordered stream on the way through, so a card going amber sits next to
whatever caused it. Standing notices come from the notice store because those can still be acted
on; everything earlier comes from the journal and is read-only by construction, there being nothing
to do about something that has finished happening. Two records of what happened would drift the
first time one was written to and the other was not.
