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

## The system dock

**Scope: universal. Not built.**

System tools -- a terminal, Settings, the theme, whatever the system considers its own -- open as
cards by default. That stays the default, because a card is the honest answer: the thing is on
your page, where you put it, and it behaves like everything else on the page.

But there is a second place they can live, for people who want it, and it is a setting rather than
the default. **An area that slides out from any side of the content frame**, holding the things
you want permanently to hand. On Anomalous that is Settings, the theme, the system tools. It is a
dock: not a page, not a card, not a window -- an edge you pull.

Any of the four sides, and the side is the person's choice, with one consequence that is not just
cosmetic.

### The Reaction dock

**If the dock is placed at the top, it merges into the bar.** It does not stack above it, below it
or beside it -- it becomes part of it, and the result is the one bar that holds everything: system
tools, the Reactor, the window keys where there is a window, whatever a package has contributed.
The **Reaction dock**, the universal dock.

That merge is the reason the side matters. The top bar is always available, in both products, and
it is the only part of the surface that is. A thing that lives in it is a thing you never have to
go and find. So the top is not one of four equal choices: it is the choice that says "this is
always with me", and merging rather than stacking is what keeps that true -- two bars at the top
is two things to look past, and the second one would make the first a decoration.

## More than one application, full screen

**Scope: universal. Partly built.** The stage already holds several cards and arranges them by
split or picture in picture ([HAZ-0001](HAZ-0001-the-lattice.md)). What is not worked out is the
docked case: several full-screen *applications*, each of which believes it has the display, each
with its own idea of what full screen means, and a person who needs to get between them without
the surface becoming a window manager again. That is an open problem and it is named here so it
does not get discovered late.

## Moving between desktops

**Scope: universal. Cheap, and not built.** A hotkey that scrolls through saved arrangements the
way you flip through albums -- one gesture, held, with the arrangements going past, rather than a
list to open and an item to pick. The overview exists; what is missing is the hands-on-keys way
through it.

And each arrangement wants **a description under its name**. A grid of schematics tells you what
shape an arrangement is, which is not the same as what it is *for*, and a month later the shape is
not enough to tell "3D work" from "3D review".
