# LAM-0003: Controls

> **Scope: universal**, unless a section says otherwise. See [LAM-0000](LAM-0000-scope.md).

Not built yet, except where this says otherwise. Written down because the decision is made and
the reasoning is the part that gets lost.

LAM-0001 covers the surface and its model, LAM-0002 the way it looks. This covers the things you
press, and it exists because the two of them left a gap: a control is neither a card nor a colour,
and after AI it is not what it used to be either.

## A control does more than one thing, and says so

Pressing a system tool -- a console, a monitor, whatever the host considers always-available --
opens it as a card on the page. That is the ordinary answer and it is the one you get for free.

Hovering offers the other answer. The tooltip is where the alternative lives: **open it full
screen instead**, swapping the surface the way a tablet swaps an application, rather than adding
a card to a page you had arranged the way you wanted.

Two actions, one control, no second button. The default is the common case and the alternative is
one hover away, which is the right ratio: a control that forces the choice every time is a
control that has made its own indecision your problem. This generalises -- wherever a control has
an obvious action and a reasonable second one, the second one belongs in the hover, not in a menu
and not in a modifier key nobody will discover.

## The tooltip is a surface, not a string

This is the part that changed.

A tooltip used to be a label: a few words explaining what a button does, written once, true
forever, useful mainly to someone who had not used the application before. That is a tiny idea and
it was the right size for interfaces that were fully specified before they shipped.

Here a tooltip is a small control surface. It can hold text, and it can hold controls -- the
alternative action above is the first example. It can be built when it is opened rather than
written in advance. **An agent can hook it and change what it offers**, because the agent knows
something about this moment that the person who wrote the button could not have known: that this
is the console attached to the job that is failing, that there is a newer version of the thing you
are hovering, that the last three times you opened this you went straight to full screen.

That is the whole reason to take this seriously rather than treat it as a flourish. Dynamic
interfaces are not a nice idea now, they are the normal case: AI is half of the equation in both
Antimatter and Anomalous, and half the equation gets to put things on the screen. A control that
cannot change is a control the other half cannot use.

The constraint that makes it safe is LAM-0002's: it can change what it offers, but it cannot
change how it looks. Dynamic content inside a fixed visual language is a system that can surprise
you usefully. Dynamic content in a dynamic language is a system you cannot read.

## What counts as a system tool here

**Scope: split, and that is the point.** The mechanism is universal; the list is not.

On Anomalous this is the host's list: console, monitors, whatever the operating system considers
always-available. On Antimatter the honest equivalent is the side panels the current interface
already has -- terminal, vitals, snitch, the ones Lambda's Reactor now files under System. They
are already the always-available tools of this application, they are already adapted into atoms,
and promoting a few of them into the bar costs nothing but the choosing.

The choosing is the open question. A bar with every panel in it is a tool bar, which is the thing
this interface is supposed to be an argument against.

## Where this is going

Anomalous's desktop layer takes this whole folder, not just the lattice. The controls are part of
the design language and not a detail of this application: a card, a glyph, a hover that offers a
second action, a tooltip an agent can fill. Keeping them written down here is what makes the
promotion a port rather than a rewrite.
