# LAM-0005: The dock, and properties that follow focus

> **Scope: universal.** See [LAM-0000](LAM-0000-scope.md).

Visual Studio got two things right that most interfaces since have ignored. One of them belongs
here. The other turned out to be a window in disguise, and the record of getting that wrong is
below, because the reasoning is the part worth keeping.

## A toolbox docked to a side -- withdrawn

An earlier draft of this document put system panes in a pane docked to an edge of the content
frame, any of the four, right by default. It is kept here because the reasoning was half right and
the half that was wrong is instructive.

Right: a thing you are changing should stay visible while you change it, so Settings must not be
a modal. Wrong: the conclusion that it therefore needs a pane of its own. **A side pane is a
window that has agreed to stay still.** It has an edge, a region the rest of the surface must
make room for, and a show/hide state -- which is the whole of a window except for being
draggable. Adding one to an interface whose argument is that there are no windows was the kind of
mistake that only looks obvious afterwards.

## Inlaid in the desktop

The desktop is not a backdrop to be decorated. **It is the home**, and it is the only surface
there is, so the things the system offers are laid *into* it rather than parked beside it.

Settings opens inlaid. It occupies the page area, flush with the surface, with no border of its
own and no shadow -- the desktop is still there, visible through and around it, because the
settings are about *that*, and transparency is how a layer is supervised rather than hidden
([LAM-0002](LAM-0002-art-direction.md)). It is not a dialog, it is not a pane, and it is not
somewhere you navigate to. The desktop is showing you its own controls.

Which also settles what happens to the four sides, the show/hide state and the room the rest of
the surface had to make: there are none, because there is no pane. One surface, as advertised.

## The pane follows focus

This is the better of the two ideas.

The focused card -- the one you clicked, the one that is highlighted -- **takes control of the
pane**. It becomes that card's properties: what this card is, what it is showing, what can be
changed about it, what it is connected to. Click a different card and the pane becomes that card's
properties instead.

One pane, always in the same place, always about the thing you are looking at. The alternative --
a properties window per card, or a dialog you open and close, or settings buried in each card's
own chrome -- is how you get an interface where the same kind of control lives in a different
place depending on which developer wrote it.

With nothing focused the pane goes back to being the Reactor: the catalogue of everything you
could place. That is a pleasant symmetry rather than a trick. With nothing selected the useful
question is "what could be here", and with something selected it is "what about this thing".

### What this asks of an atom

**Scope: universal, and already half-true.** An atom declares a schema -- `AtomSpec.accepts`, in
`lambda/core/atom.ts` -- which exists so that props can be filled in and defaulted. That schema is
exactly what a properties pane renders. It was written for a different reason and turns out to be
the right shape, which usually means the model was right.

**Built**, as `lambda/ui/Properties.tsx`, leading the Reactor rather than replacing it: the two
are not exclusive in practice, because the commonest reason the pane is open at all is to put
another piece next to the one you are looking at, and a pane that hid the catalogue the moment
you touched a card would make that impossible. The ordering carries the claim instead.

What it cost to build was nothing, and that is the point worth recording: the schema was already
declared, `set-atom-props` was already an operation, already classified by policy and already
covered by tests. The only missing piece was something a person could touch. Until it existed,
**every atom's schema was unreachable** -- the Reactor placed everything with `props: {}`, so two
clocks showing the same time zone was not a missing feature, it was the only possible outcome.
The first thing the pane revealed is that no shipped atom declared anything but a string, which
is what a schema dialect looks like when three quarters of it has never been used.

What is still missing is the live half: a pane showing a card's *state* rather than only its
settings, and -- per [LAM-0003](LAM-0003-controls.md) -- an agent able to put something in it
that the author of the card never anticipated.

### What this asks of a package

**Scope: desktop.** A module from a package ([LAM-0004](LAM-0004-packages.md)) gets its properties
rendered by the system, in the system's visual language, from what the module declares. It does
not draw its own properties panel, and it does not get to. That is how a surface holding modules
from four different vendors stays legible -- the same control in the same place, whoever wrote the
thing it controls.

## System tools

**Scope: universal. Partly built.**

System tools -- a terminal, Settings, the theme, whatever the system considers its own -- open as
cards by default. That is the honest answer: the thing is on your page, where you put it, and it
behaves like everything else on the page.

The ones that are about the surface itself open inlaid instead, as Settings does. The test is
simple: a terminal is a thing you use *on* the page, so it is a card; the theme is a thing you do
*to* the page, so it is laid into it. Getting that backwards gives you either a settings window
or a desktop you cannot put a terminal on.

### The Reaction dock

**Scope: universal. Not built.** The top bar is the only always-available part of the surface, in
both products. So anything that must be reachable from anywhere lives there and nowhere else:
system tools worth promoting, the Reactor, the window keys where there is a window, whatever a
package has contributed ([LAM-0004](LAM-0004-packages.md)).

One bar. Not a bar plus a dock, and not two bars -- the second would make the first a decoration.
The **Reaction dock**: the universal dock, and the only furniture on the surface.

The open question is which few things get promoted into it, because a bar with everything in it
is a tool bar, which is the thing this interface is supposed to be an argument against.

## More than one application, full screen

**Scope: universal. Partly built.** The stage already holds several cards and arranges them by
split or picture in picture ([LAM-0001](LAM-0001-the-lattice.md)). What is not worked out is the
docked case: several full-screen *applications*, each of which believes it has the display, each
with its own idea of what full screen means, and a person who needs to get between them without
the surface becoming a window manager again. That is an open problem and it is named here so it
does not get discovered late.

## Moving between desktops

**Scope: universal. Built.** ctrl-alt-left and ctrl-alt-right walk the shelf, borrowed from the
chord every Linux desktop already uses for the thing an arrangement most resembles. A switcher
shows the shape you landed on, the ones either side of it, the name, the note and where you are
in the shelf, and fades -- because a flick with nothing to look at asks you to work out where you
are from the surface itself, which is exactly what flicking is meant to avoid.

The shelf is a ring. An album has a last page, but with two or three arrangements a hard stop
means the same chord works going one way and does nothing coming back, which reads as a broken
key rather than as an edge.

Each arrangement also carries **a description under its name**. A grid of schematics tells you
what shape an arrangement is, which is not the same as what it is *for*, and a month later the
shape is not enough to tell "3D work" from "3D review". The field had been in `View` and in the
search index since the shelf existed, with nothing able to write one: every arrangement was
findable by a description none of them could have.
