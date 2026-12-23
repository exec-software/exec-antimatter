# LAM-0009: The desktop is the root

Status: accepted
Supersedes the root-shape assumption in LAM-0001.

## The claim

The surface is a free desktop. Everything else sits on it.

Not: the surface is a page that can be arranged four ways, one of which is a desktop. That was
the shape, and it was upside down -- it makes the desktop a mode, and a mode is the one thing it
must not be.

## What this changes about Antimatter

Antimatter is one card on that desktop. The view you get on opening is that card full screen.

The rail, the transcript and the composer are inside it either way. That is why full screen
carries them along, and why leaving full screen does not take the application apart: it was never
assembled. Escape, and the whole application is a card you can drag, resize, roll up to its
title, wire to a clock, or set beside a second one.

The familiar interface is therefore not a special case anywhere in the code. It is `stage`,
pointing at one card -- the same mechanism that makes any card full screen.

## Two questions that were sharing an answer

**What does the surface default to?** Nothing. A blank desktop. A desktop that arrives already
arranged by its author is what this whole design is a reaction against. (`defaultLattice`.)

**What is on screen when I open Antimatter?** Antimatter, arranged. A package ships pieces and
prewired arrangements -- bricks and the instructions on the box -- and this is Antimatter's
instructions: build the flower. Somebody who installed a chat application opens it and finds a
chat application. (`shippedLattice`.)

These are different questions. Another package installed on the same desktop answers the second
one differently and does not get to answer the first. Keeping them apart is what makes the
desktop a substrate rather than Antimatter's window.

## Chrome is pieces too

The menu bar is an atom (`lambda.bar`). Place one on the desktop and the chrome bar stands down.
The same component draws both; it takes a single `chrome` flag for what genuinely differs --
an edge, the window drag region, the window buttons -- and reads the rest from a published shell
handle, because the atom registry does not know about the shell and should not.

Which turned up the rule for anything that becomes a piece:

> **If a control can be placed, the things it carries that belong to the *window* cannot go with
> it.** Window buttons on a card you can drag anywhere, or delete, are worse than no window
> buttons at all. When the chrome steps aside, they come back on their own.

A surface that lets you move anything has to make the few things that cannot move obvious rather
than losing them.

## Consequences for the pieces

A molecule's `atoms` is optional. A layout card holds a region and genuinely has none; requiring
the array meant every layout card carried an empty one to satisfy a type, and that cost something
real -- `place-molecule` crashed rather than refused when the field was absent, because the type
promised what the data did not always have. Read it through `atomsOf`.

## All of it, now

The palette, the arrangements overview, the launcher and Settings are all atoms as well as
overlays, by the bar's recipe: publish what the shell can do, take one `home` flag for what
genuinely differs, register an atom. Only the instruments are still overlay-only.

Each is reachable by a **pin** in the overlay's own header -- the thing is open, you want to keep
it, so you say so where it is. A card reachable only through the launcher, by somebody who
already knows it exists, is no way to find out that it does.

### What turning chrome into pieces keeps costing

Four separate ways to lose something, one per screen converted:

1. **The window buttons** lived on the chrome bar, so placing a bar card meant the window could
   no longer be closed. They are the window's, not the bar's; they return to the corner on their
   own.
2. **Clearing the surface** hid a bar card while the chrome stayed down -- no bar at all. The
   chrome now asks whether it can *see* one.
3. **Dead close buttons.** A card closes by its own frame; the overlay's close had to be told it
   is not in charge of its container. Three times.
4. **Legibility.** Floating cards were 0.86 opaque, fine for a clock, hopeless under Settings.
   Per LAM-0002 opacity means the page has gone back -- a card on the desktop has not gone
   anywhere, so it is near-solid.

None of these were visible while the thing was chrome, because chrome has one home and never has
to say which of its habits are really about being chrome. Expect a fifth on the next one.
