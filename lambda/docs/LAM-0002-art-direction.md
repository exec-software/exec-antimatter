# LAM-0002: Zen with data

> **Scope: universal**, unless a section says otherwise. See [LAM-0000](LAM-0000-scope.md).

Lambda has to put more on screen than the current interface does and feel calmer doing it. Those
pull against each other. The resolution is borrowed rather than invented, and it was checked
against the source rather than taken from the brief alone.

## Where this comes from

**Glyphica** supplies the visual discipline, by way of this house's own brief for Cribaal
(`cribaal/SEED_PROMPT.md` §6) and a look at the game itself. The brief names a near-empty
vignetted field, a restricted palette with one accent, flat geometric shapes, concentric rings,
thin lines and dashed circles, and tall condensed display type. All of that holds. Two things are
worth correcting or sharpening, because they change what the code does:

**The field is light.** Warm bone, with the vignette darkening the corners — not the near-black a
reading of "vignetted field" suggests. Lambda is a global theme with light and dark variants, so
this document names roles rather than hex values, but light is the one that was designed first and
dark is the variant.

**There are almost no containers.** This is the actual mechanism behind "huge amounts of
information, calmly presented", and it is the part a brief does not convey. Nothing on that screen
sits in a card. There are no panel borders, no headers, no rounded rectangles. Labels, numbers and
readings sit directly on the field, and hierarchy comes from **size and opacity** instead: the
clock is enormous, the active words are mid-grey, the ambient numbers are barely there. A reader
takes in the important things first and can find the rest by looking harder.

That is the single most important thing to carry over, because it is the opposite of what a
dashboard normally does, and the opposite of what the current Antimatter interface does.

**Half-Life** supplies the register — the name already nods to it, Lambda being the HEV suit:
industrial, legible under pressure, hazard markings used as information rather than decoration. A
reading that matters is a bar with a number on it, not a gradient.

Cribaal deliberately avoided parchment and neutral greys "which read as Glyphica" and went gold on
black. Lambda must not borrow Cribaal's gold either, or two products in this house become one.

## The roles

Named, not valued, because light and dark both have to satisfy them and a third variation may come
later.

| Role | What it is for |
| --- | --- |
| `field` | The surface. Softly vignetted toward the edges. Carries no texture. |
| `line` | Hairline geometry: rings, dashed circles, connectors, dividers. Lighter than body text. |
| `ink` | Body text and labels. |
| `ink-dim` | Ambient figures: present, readable on purpose, never competing. |
| `display` | The one or two numbers a glance is for. Largest thing on screen. |
| `accent` | **One** colour. Live values, the selected cell, hazard states, and nothing else. |

Accent discipline is the rule most likely to be broken and most costly to break: on the reference
screen a rough eighth of the pixels carry it. A surface where six atoms each chose a colour is
precisely what this is a reaction against.

## What this means for a lattice

**Cells draw no chrome at rest.** No border, no title bar, no background. A cell's controls appear
on hover or keyboard focus and are invisible otherwise. A surface holding twenty atoms cannot
afford twenty title bars competing for attention.

**Empty is a state, not a gap.** An empty cell is quiet field with its affordance at the centre,
not a dashed box labelled "empty". A lattice with room in it should look composed, not unfinished.

**Numbers are typeset, not decorated.** Tabular figures, aligned, unit smaller and dimmer. A
reading earns a ring only when the ring carries the reading.

**Bars are flat and chromeless.** Two rectangles, no border, no radius, no gradient — as under the
clock and under each hotbar slot on the reference screen.

**Rings and dashed circles are the house motif**, and they are already in this codebase:
`AtomIndicator` draws an elliptical orbit and the avatar's `Reactor` draws a containment ring with
control rods. Lambda's chrome should look like it came from the same hand.

**Density is earned by hierarchy, not by shrinking.** Below an atom's `minPixels`, the atom is not
drawn small — the cell shows its name and its single most important number. That is what
`SizeHint.minPixels` is for.

## Not yet decided

The display face. Nothing is bundled, and a condensed face has to be licensed or generated and
logged the way Cribaal logs its assets in `ASSETS.md`. Until then Lambda uses the existing type
with tightened tracking on figures, which is a stand-in and reads as one.

## The bar

One bar, at the top, built the way a DAW builds one: small square controls of equal weight,
grouped by what they do, with a hairline between groups. No words where a glyph will do, and no
glyph without a title -- the tooltip is how the set gets learned the first time.

A control is dim at rest, and **lit in the accent when it is doing something**. That is the whole
state model, and it is why snap is a visible toggle rather than a preference: a mode you cannot
see the state of is a mode that will surprise you. Region controls appear only when a region is
selected, because a control that cannot act is worse than an absent one.

## Iconography

The glyphs are in `lambda/ui/icons.tsx`, in one file, so the set stays a set. A borrowed icon
beside a bespoke one reads as a mistake even when nobody can say why, and icons are the part of an
interface people learn once and then read without looking -- which only works if every one of them
was drawn to the same rules.

The rules are this document's: one stroke weight on a 16-unit grid, squared caps rather than round
because this is drafting and not handwriting, no fills except where a fill is the meaning, and
`currentColor` throughout so a glyph is dim, lit or accented purely by the text colour around it.

Legibility at size beats accuracy of metaphor. The Reactor glyph was two crossed orbits, which is
the more obvious drawing of an atom and completely illegible at fourteen pixels: the strokes cross
four times within a few pixels and it reads as a smudge. One orbit, which is also what the
existing `AtomIndicator` draws.

## Let the eye close the shape

The buffer card's frame is four corner marks with nothing joining them, and people read a window
there anyway. They fill in the four edges that were never drawn, and they do it without noticing
they are doing it.

That is worth naming because it is the most useful trick available here, and it is not a trick --
it is how seeing works. Given enough of a shape, the eye supplies the rest, and the supplied part
is perceived just as strongly as the drawn part. Four corners carry a rectangle. Two ticks carry
an axis. A gap in a line is still a line.

What it buys is the thing this whole document is trying to buy: **the quiet of drawing almost
nothing, with the legibility of having drawn it all**. Every edge not drawn is one less line
competing for attention, and nothing is lost, because the shape still arrives.

It buys something else that matters more for where this is going. A closed rectangle makes a
promise -- a title bar, controls, a thing you manage. Corner marks make no promise, so a card
shaped enough to be picked up instantly is still free to become something that is not a window at
all. People bring forty years of window habits and those habits mostly work; then the thing turns
out to snap to other cards, go full screen without taking over, and hold a region of its own, and
none of that contradicts the shape they read. A new idea got picked up without anyone being
asked to learn it.

So the rule, when a shape is needed: **draw the corners, the ends, the joints -- the places the
eye actually looks -- and leave the spans alone.** Draw the whole outline only when the outline is
the information.

## Transparency, which is not a decoration

**Scope: universal.** Translucency is a tool here, and it is load-bearing rather than pretty.

The reason is what Anomalous is. It treats an operating system as **a harness for AI** -- and a
harness that cannot be seen into is not a harness, it is a box with something in it. Things will
be happening on this surface that nobody typed: an agent arranging cards, a module reporting from
the backdrop, work proceeding behind the thing you are looking at. **The ability to see through a
layer is the ability to supervise it.**

So depth is expressed by letting light through rather than by stacking opaque rectangles. A thing
in front does not delete what is behind it; it sits over it, and what is behind stays legible
enough to be noticed changing. That is also the honest reading of the stage
([LAM-0001](LAM-0001-the-lattice.md)): full screen is not exclusive, and a surface where nothing
can ever fully hide the system is a surface you can trust with an agent.

The discipline that keeps this from becoming a Vista pastiche is the one already in this
document: **transparency carries information, never atmosphere.** How much light comes through
should mean something -- how far back a layer is, how much attention a thing is asking for, how
much a background is being held back. Blur to taste, but if an opacity cannot be explained in a
sentence, it is decoration, and this interface does not do decoration.

## What the browser draws, and the line Lambda drew itself

Two things get a colour nobody here chose.

The first is the browser. A dropdown's list, a checkbox, a slider, a text selection and a focus
ring are drawn by the engine, from its own palette, and `color-scheme: dark` does not reach most
of them. A dropdown is the loudest: its list takes its colour from the `select` and its
`option`s, and a transparent background resolves to white, so opening one on a dark field is a
flash of white at the exact moment you are looking straight at it. All of them are now said
outright in `theme.css`, against `--lam-accent` and `--lam-field`. The closed control is the
colour of the field rather than transparent -- indistinguishable on a flat field, and unlike
transparent it is a colour the list can inherit.

The second was ours. A floating card had a hairline ring on all four sides, and a rectangle
with a line round it is a window whatever the rest of this document says. It was doing the work
the corner marks are for, in the manner of the thing Lambda exists to replace. What says *card*
now is what should have been saying it: near-solid where the surface behind it is not, a
shadow, and the three marks. A card holding a whole application and a card holding a clock are
the same object, which is the point of there being one kind of card.

## The pointer

**Scope: desktop, taken early.** On a desktop the cursor belongs to the system. Lambda is not
the system yet, so this is the one piece of Anomalous drawn before there is anything to hand it
to -- which is the point: the drawing exists and is right before the question of who owns it
comes up, and on Linux today it costs nothing to have.

Eight shapes, to the same rules as the icons: one weight of line, no fill where a line will do.
Each is a dark halo under a light line, which is what lets one drawing land on a dark field, on
a white code block and on a photograph without a second version of it. Only the live pointer is
the accent, because it is the only one making a claim -- that what is under it does something.

That one is a repair as much as a theme. A button in a browser wears the plain arrow unless
somebody says otherwise and nobody had, so the oldest affordance there is was simply missing.

They are generated by `lambda/ui/cursors.py` and pasted into `theme.css`. A cursor is an image
and an image cannot read a CSS variable, so each theme carries its own eight; written by hand,
a surface ends up with five of eight. Not done: the diagonal resizes other than south-east, and
anything that means *wait* -- Lambda has nothing that blocks long enough to need one.

## Motion that lies

Two rules, both learned by breaking them.

**A card under the pointer tracks the pointer exactly.** Interpolating a drag is the one place
where motion is a lie: you are holding the thing, and the surface showing it slightly elsewhere
is the surface disagreeing with your hand. So `.lam-settling` -- the transition that makes a card
move smoothly when something *else* moves it -- is taken off for the duration of a drag, and
nothing animates a card while it is held.

Which turns out to have a sharp edge. The arrival animation ends on `transform: none`, and with
`animation-fill-mode: both` it goes on applying that for as long as the class is there. An
animated property beats an inline style, so a card dragged by setting its own transform does not
move at all -- the pointer goes, the card stays. `backwards` is the correct fill: hold the
*start* state before the animation runs, and let the end state be the natural one, which it
already was.

**A drag costs the document one operation.** It used to dispatch one per pointer move: the whole
pipeline, a hundred and twenty times a second, for a gesture whose only outcome is one rectangle.
That is what made dragging feel like dragging something heavy, and it put a few hundred steps
into undo, so undoing one drag meant holding the key down. The card is moved on the element,
coalesced to animation frames, and the lattice hears about it when you let go.

The pair generalise: **show the truth at pointer rate, tell the document once.**

Two smaller ones follow from the same thought. A drop preview fades in over ninety milliseconds
rather than appearing whole in a single frame -- that is the one moment in a drag when the
surface is answering a question, and a hard cut reads as a glitch rather than as an answer. And
a drag carries a small plate with the name on it, in the surface's own colours, instead of the
browser's default, which is a translucent photograph of whatever element the drag began on: a
smear for a 24-pixel key, a wide strip of list for a row in the launcher. Deliberately not a
preview of the card, because a preview would promise a size the drop does not always honour.

All of it answers to the motion setting and to the system's `prefers-reduced-motion`. Motion here
is expressive, and expressive motion is the kind a person is entitled to decline.

## What this cannot reach, here

**Scope: application.** Lambda styles what it draws. Antimatter's existing panels were written for
the current interface and are adapted rather than redrawn, so inside a card they keep their own
borders, their own buttons and their own type -- which is a direct violation of the no-containers
rule a few paragraphs up, visible in any card holding one.

That is a limit of being a guest, not a decision. An application cannot make another part of
itself obey a theme it did not write, and rewriting thirteen panels to prove a point about
borders would be a poor trade while the design is still moving.

**Scope: desktop.** On Anomalous the same idea is not a compromise at all. There the theme belongs
to the system, applications do not get to opt out, and a card holding an application is drawn by
the surface rather than by whatever the application thought a window should look like. The design
is identical; the power to enforce it is not. See [LAM-0000](LAM-0000-scope.md).
