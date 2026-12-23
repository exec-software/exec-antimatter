# HAZ-0005: The dock, and properties that follow focus

> **Scope: universal.** Partly built -- the Reactor is already the right-hand pane this describes.
> See [HAZ-0000](HAZ-0000-scope.md).

Visual Studio got two things right that most interfaces since have ignored, and both of them
belong here.

## A toolbox, docked to a side

System panes -- the Reactor, Settings, whatever the system considers its own -- dock to an edge of
the main content frame. Any of the four, **right by default**, because that is where this kind of
pane has lived since people started docking them and there is no reason to be clever about it.

They dock to the *content frame*, not to the window and not over the page. The distinction
matters: a pane that floats over the surface hides the thing you are working on, and a pane that
pushes the surface aside does not. Settings opens here rather than as a modal, which is the whole
argument -- you are changing something *about* what is on screen, so what is on screen should stay
on screen while you change it.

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
`hazmat/core/atom.ts` -- which exists so that props can be filled in and defaulted. That schema is
exactly what a properties pane renders. It was written for a different reason and turns out to be
the right shape, which usually means the model was right.

What is missing is the live half: a pane showing a card's *state* rather than only its settings,
and -- per [HAZ-0003](HAZ-0003-controls.md) -- an agent able to put something in it that the
author of the card never anticipated.

### What this asks of a package

**Scope: desktop.** A module from a package ([HAZ-0004](HAZ-0004-packages.md)) gets its properties
rendered by the system, in the system's visual language, from what the module declares. It does
not draw its own properties panel, and it does not get to. That is how a surface holding modules
from four different vendors stays legible -- the same control in the same place, whoever wrote the
thing it controls.
