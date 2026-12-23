# LAM-0008: The wiring layer

> **Scope: universal**, except where marked. Built, and in use. See [LAM-0000](LAM-0000-scope.md).

The layer where a person joins one piece to another. It is the part of [LAM-0004](LAM-0004-packages.md)
that a person can touch: packages ship pieces, and this is where the pieces become connected.

## A layer, not a screen

The wiring is **the same desktop under a different lens**. Not a separate editor you navigate to,
not a document you open — the identical cards in the identical places, with their connections
made visible and editable.

This is the single most important decision here, and it is not about convenience. A separate node
editor teaches people that there are two things: the real desktop, and the programming one.
Almost nobody crosses from the first to the second, because crossing means leaving — leaving your
work, your context, and the thing you were in the middle of. Here you cross by looking harder at
what you already have, and your work is still in front of you while you do it.

The same argument appears throughout: one pool rather than directories, one location rather than
places, free mode as the substrate rather than one mode of several. Different lenses, one thing
underneath, no elsewhere.

## The vocabulary is already the design

**Valence** was in [LAM-0001](LAM-0001-the-lattice.md) before any of this existed: *what may bond
with what*. That is not a metaphor that happens to fit. A port carries named types, two ports
join only if they share one, and that is a permission question before it is a visual one — which
is why `connect` is classified as `execute` and goes through the policy chain.

Joining two pieces that never agreed about each other is the moment somebody supplies the consent
neither vendor could. That is a decision somebody should be present for.

## Ports carry names, not shapes

Compatibility is decided by a named type rather than a structural match. Structural matching is
more clever and worse: it connects things that happen to have the same fields, which is how an
interface silently wires a temperature to a volume. A name is a claim somebody made on purpose.

Outputs are many by default and inputs are one, because a value can be read by anything while two
things writing to the same input is a question with no good general answer. A port that genuinely
merges says so.

## Making it usable by somebody who has never seen one

The thing that makes node editors hard is not the lines. It is that nothing tells you what is
possible, so you learn the rules by failing: drag, drop, nothing happens, no explanation. Four
decisions, all cheap:

- **While a connection is being dragged, every port that cannot take it fades.** You are left
  looking at the answer rather than at the whole surface.
- **A faded port still says why on hover.** "That one is dim" is not an explanation, and the
  reason is one short sentence.
- **Values visibly travel the wire.** A line asks you to believe something is happening along it;
  a thing moving along the line is the claim and the evidence at once. What went past is said in
  small type by the destination, because a pulse tells you *that* and the value tells you *what*.
- **Studs stand off the card edge.** In a docked arrangement two cards share a boundary, so an
  input and the neighbouring output would land on the same pixel column and become one unhittable
  target.

## Cycles are refused, and the refusal is conservative

A feedback loop is meaningful in a dataflow system — audio graphs are full of them — but values
here are **pushed**, so a cycle is an infinite loop in the interface rather than a fixed point.
It is refused at the moment it would be drawn.

Pushing is the right trade for an interface, whose whole job is that the screen already shows what
is true; polling consumers or evaluating on a schedule is better for a compiler. If this ever
becomes pull-based, the refusal can be relaxed, and `core/wiring.ts` says so where the check
lives.

## Transport is a piece, not a property

**Scope: desktop.** One desktop reporting on a flow running in another arrives as two blocks: a
Send and a Receive, agreeing on a channel name.

It could have been a property of a bond — a checkbox saying "and also send this elsewhere" — and
then every atom, every bond and every inspector would have grown a notion of remoteness. As
pieces, the surface stays exactly as it was and they compose like everything else. **When
something can be a piece, it should be a piece**; that is the test this layer exists to make
cheap.

A channel is a name and nothing else: no registry, no discovery, no ownership. The cost is that a
typo silently never connects, which is why the Receive block says whether anything has ever
arrived — a name nobody is sending to has to look different from a name that is merely quiet.

Send and Receive on the same name are a connection *outside* the graph, so cycle detection cannot
see it. Guarded by re-entrancy, which is the one guard that works without understanding the shape
of the loop.

## A declared port must be an honoured port

A port that is declared and never published is worse than no port at all. The launcher offers it,
this layer draws it, somebody connects it — and then nothing arrives, and what they conclude is
that the wiring does not work, not that one atom was lying.

This is a rule for anything shipping an atom, and it is worth stating because the cost of
breaking it falls on the whole surface rather than on the atom that broke it.

## Open

- **Pull as well as push**, which would allow feedback and let expensive sources stay idle until
  something asks.
- **Transforms between types**, so `instant → text` does not need a block in between. The risk is
  that implicit conversion is how a temperature becomes a volume, so any such thing should be
  visible on the wire rather than silent.
- **Wiring across packages at install time**, which is what a shipped arrangement would need in
  order to arrive already connected.
