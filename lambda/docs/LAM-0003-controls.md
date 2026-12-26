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

## The menu under the pointer

A right-click opens the commands that act on what is under it. It holds no list of its own: a
command already says what it is called, what group it is in, whether it applies right now and --
since this -- what it acts on, so a second list kept beside the first would be a second
description free to disagree with it. Same rule as the plugin packages and the host pages.

`subject` is the whole of the addition. `'cell'` or `'card'` means the command is about
something you can point at and belongs in the menu; naming nothing means it changes the surface
rather than a part of it, and stays in the palette where you went looking for it on purpose. The
first version filtered by category instead and offered eighteen things, five of which replaced
the whole arrangement -- a menu that answers every question is a menu you read instead of use.

This is how a division gets deleted. Splitting a region was two clicks and undoing it meant
selecting the region first and knowing that clicking it had selected it; the command existed and
was, for practical purposes, unreachable. A right-click names its own subject, which is the one
thing a right-click is unambiguous about.

It does not take the gesture inside a card, in a text field, or over a selection. A guest
application has its own menus and the browser has one of its own, and helping ourselves to the
gesture everywhere would be Lambda taking something it does not own. The strip, the edges and
the page are Lambda's; the inside of a card is not.

**Keys belong to the menu, not to the window.** The first version listened on the window with
capture, so Enter ran whatever was highlighted wherever the keystroke was aimed -- press Enter
in the composer with a menu open behind it and the surface splits itself in two. It did exactly
that, to a real arrangement, during testing. A menu that can act on a keystroke meant for
something else is worse than a menu with no keys at all, and this one offers to cut a page
apart. It takes focus when it opens, handles its own keys, and closes when focus leaves.

## A key in the bar is an entry, not a button

Each key along the right of the bar is an application entry in the sense LAM-0011 means it: a
dynamic unit. It answers two gestures, and the answers differ on purpose.

**Click it and it comes onto the page.** Where depends on where your work is, which is the whole
of the rule:

| You are | It arrives | Because |
| --- | --- | --- |
| With an application full screen | Over the top, as a card you can move | Taking the screen away to show somebody a terminal is the behaviour being replaced |
| In free mode | Emplaced into the page itself | The page *is* the work, so a tool belongs on it rather than over it |
| Having asked for panes | In a drawer down the right | The one answer that disturbs nothing, for somebody who thinks of these as drawers |

A card arriving over a full-screen application is kept above it explicitly. This is not a detail:
a card placed on the page while something is staged is *behind* it, so without that the gesture
looks like it did nothing at all, which is the worst failure a control can have.

**Drag it and it is always a floating card**, wherever you let go. A drag is a statement about
placement, and a rule about the current mode that overrode it would make one gesture mean two
things. It carries its own kind rather than a plain atom, because a plain atom dropped against a
region divides it, and "put this here" must never sometimes mean "rebuild this region".

An entry naming more than one atom arrives as **one molecule**, not several cards. It is one
thing with parts. Handing somebody three loose cards would be the kit argument misapplied: a kit
is pieces you *may* take apart, not pieces you are handed loose.

The chords are unchanged and still summon the overlay form. A thing you want for four seconds and
a thing you want beside your work are different wants, and the surface now has a gesture for each.

## Where this is going

Anomalous's desktop layer takes this whole folder, not just the lattice. The controls are part of
the design language and not a detail of this application: a card, a glyph, a hover that offers a
second action, a tooltip an agent can fill. Keeping them written down here is what makes the
promotion a port rather than a rewrite.
