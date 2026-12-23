# LAM-0001: The lattice

> **Scope: universal**, unless a section says otherwise. See [LAM-0000](LAM-0000-scope.md).

Lambda is Antimatter's next interface, and the prototype of Anomalous's desktop layer. It is
developed beside the current interface, never on top of it: the legacy shell is untouched, and
either one can restore the other from its own settings.

This document defines the model. The model is the deliverable — the React in `lambda/ui` is one
renderer of it, and the one that gets promoted to Antimatter Next and then to Anomalous is the
document format and its operations, not the components.

## Why not a window manager

The premise is that AI changed what an interface is for. A desktop built before it assumes a
person goes and finds information: menus to hunt through, windows to arrange, a file manager to
browse. Most of that machinery exists to help someone *locate* things. When an agent can retrieve
and assemble what you need, the scarce resource stops being navigation and becomes **presentation**
— what is on screen, in what form, next to what else.

So Lambda has no windows to manage and no menus to hunt. It has one surface, and everything that
was a menu entry, a page, a panel or a gauge becomes a thing you can put on it.

The ancestor is the Mac OS X Dashboard: search for a widget, put it where you want it, make the
space yours. What Dashboard never had was a second user. Lambda's surface has to be equally usable
by a person dragging with a mouse and by a model asked to "show me the three GPUs and the queue
beside the chat" — which means the arrangement cannot live in component state. It has to be a
document.

## The vocabulary is the model

Before the list: **the chemistry is not a naming scheme.** It is the design philosophy, and every
word in it is a structural claim that can be checked against the code. If a name is being used
decoratively, either the name is wrong or the thing is.

Matter gets its variety from a small number of element types combining under a few rules. Not
from thousands of special cases -- from composition. That is the whole argument of this interface
restated in a form people already understand, and it is why the vocabulary keeps turning out to
have the answer already:

- An **atom** is *indivisible*. That is the test, not a flourish: if it can be split into two
  pieces that are each useful on their own, it is not an atom and it should be two. It is also
  why an atom declares what it is and what it accepts rather than how it is drawn -- an element is
  defined by its properties, not by its picture.
- A **molecule** is atoms **bonded**. They move, save and go full screen as one because they are
  one thing. Which is why snapping needed no new concept: two cards snapped together are bonded,
  and a cluster *is* a molecule. The bond is the real idea, and composition is what bonds do.
- A **lattice** is the regular structure the whole thing sits in: positions, repetition, order. A
  page is not a canvas with things scattered on it. It has structure, and the structure is what
  can be saved, searched and reasoned about.
- The **Reactor** is where atoms come from, and reactions are how new things are made from old
  ones.
- **Valence** is the part that is not built yet and is already implied. What an atom can bond to,
  and what it cannot, is exactly the question snaplogic asks
  ([LAM-0004](LAM-0004-packages.md)): an export node is a bond site, a connection is a bond, and
  what may bond with what is a permission question before it is a visual one.

The discipline this imposes is useful in both directions. It gives a test for a proposal -- if
something cannot be said in these terms, that is a signal the model is wrong rather than an
invitation to invent a word. And it forbids stretching: no ions, no isotopes, no electron shells
because they sound good. A term earns its place by being *true* of the thing, and when the
metaphor runs out, the honest move is to stop rather than to keep going on vibes.

## The vocabulary

The metaphor is Antimatter's own, and it is load-bearing rather than decorative: it gives each
concept a name that says what it may contain.

| Term | What it is |
| --- | --- |
| **Atom** | One indivisible piece of interface: a vitals gauge, a chat composer, a model picker, what used to be a menu entry. |
| **Molecule** | Atoms bound into a unit that moves, resizes and is saved as one thing. |
| **Lattice** | The arrangement itself — the document. A crystal lattice *is* the arrangement of atoms in a solid, which is exactly what this holds. |
| **Cell** | One region of a lattice. A cell either splits into more cells, or holds content. |
| **Reactor** | Where atoms come from: searchable, filterable, and the thing you drag out of. |
| **Preset** | A named lattice shipped or saved, so a person starts somewhere sensible. |

"Canvas" and "board" are deliberately not used. Both suggest a flat free-for-all, and a lattice is
structured: it tiles, it nests, and some of its regions arrange their own contents.

## An atom is to the interface what a tool is to the model

This is the idea the whole design rests on.

A tool definition gives a model a name, a description, and a JSON Schema of what it accepts, and
that is enough for the model to use it without anyone wiring it in. An atom definition does the
same for the interface: a name, a description, keywords, size hints, and a schema of what it
accepts. A person reads the description in the Reactor; a model reads the same schema to decide
the atom can show what it has been asked to show.

The consequence is that **the same atom type appears many times with different bindings**. Eight
GPU gauges are eight instances of one atom, not eight atoms. A hex view of them is a cell whose
arrangement is `hex`, holding eight instances. Nothing about that requires a special case.

## The document

```
Lattice
  id, name, revision
  root: Cell

Cell = Split | Field | Tile | Mount
  Split   direction: row | column, children: [{ cell, fraction }]
  Field   free placement: [{ molecule, x, y, width, height, z }]
  Tile    arrangement: stack | columns | grid | hex, contents: [Molecule]
  Mount   exactly one molecule, filling the cell

Molecule
  id, title?, atoms: [AtomInstance], arrangement?
AtomInstance
  id, atom: <registry id>, props: <validated against the atom's schema>
```

Four cell kinds, because the brief asks for two traditions at once and they are genuinely
different. `Split` is the IDE and Visual Basic lineage: explicit, recursive, every pixel
accounted for. `Field` is Dashboard: put it where you want it, overlap allowed. `Tile` is the
part neither ancestor had — a region that arranges its own contents by rule, so adding a ninth
gauge reflows the honeycomb instead of making you place it. `Mount` is the degenerate case, and
exists so "one atom filling this pane" needs no wrapper.

A lattice is a tree, so an arbitrarily complex arrangement is expressible without the format
knowing anything about the arrangement: a `Field` inside a `Split` beside a `hex` `Tile` is just
a tree, and no code enumerates that combination.

## One path for every change

Every mutation — a drag, a resize, a keystroke, an agent call — is an **operation** applied by
`applyOperation(lattice, operation)` in `lambda/core/operations.ts`. Pure, total, and returning
either a new lattice or a refusal with a reason.

Nothing may mutate a lattice any other way. This is the rule that keeps the second user real: if
dragging took a shortcut through component state, the agent's view of the arrangement would drift
from what is on screen the first time someone used a mouse, and every feature after that would
have to be built twice. One path also means undo is a stack of documents, a preset is a document,
and what an agent is told is on screen is what is on screen, by construction.

## What is not decided here

- **The atom catalogue.** Which parts of Antimatter become atoms, and in what order, is a
  migration, not a design. `lambda/core/registry.ts` adapts the existing `ToolWindowDef` plugins
  so the current panels arrive as atoms without being rewritten.
- **Theming.** Lambda uses the existing tokens for now; looking different is not the point of it.
- **Anomalous packaging.** The document format is deliberately plain data with no React, no DOM
  and no Node in `lambda/core`, so Antimatter Next can read it from Matrix. Nothing more about
  the ABI is assumed here.

## One surface, not many

The clearest statement of the premise is OneNote. Not its features — its model: an unbounded page
where anything can be put anywhere, where a container exists because something was put there
rather than because a window was opened, and where there is no "which window is this in" because
there is one page.

That is what changes after AI. The windows a desktop spends its machinery managing exist to let a
person go and find things; once retrieval and assembly are something you ask for, most of those
windows stop being opened at all. A terminal that used to be a permanent fixture becomes something
that appears when a command runs and is read once. Several separate surfaces to tab between starts
to feel like an answer to a question nobody is asking any more.

So Lambda is one surface. The lattice is one document; cells divide it but do not multiply it.
Field cells, not splits, are the heart of this — a split is the familiar way in, and the thing it
is a way in to is a page you can put anything on.

## Free is the substrate, not one option among several

**Scope: universal.** The default is the free desktop: a surface where things go where you put
them and stay there. Everything else -- snapping, docking, tiles, splits, fences, the stage -- is
an **extension inside free mode**, not an alternative to it.

This is a correction worth recording, because the code can be read the other way. The cell kinds
look like peers: a field, a split, a tile, a mount, four options of equal standing. They are not.
The field is what the surface *is*, and the others are arrangements somebody opted into, running
on top of it.

The difference is not academic. If the modes are peers, then "free" is a mode you can be stuck
outside of, every feature has to be designed four times, and the question "what happens if I just
drag this somewhere" has four answers. If free is the substrate, there is one answer -- the card
goes there -- and the rest are conveniences layered over it, each of which can be absent without
leaving a hole.

It is also why snapping is a mode that is **off** by default. Snapping is the first of these
extensions, and a surface that snaps before being asked has quietly made the organised case the
real one and the free case a failure to tidy up.

## One pool, tagged

> **Scope: desktop.** Not built here. Recorded because it is the same argument as the lattice,
> arriving at the storage layer, and the surface has to be designed as though it were already
> true. See [LAM-0000](LAM-0000-scope.md).

Anomalous has no protected directories, because it has no meaningful directories at all.
Everything is a base file at the root of the drive. An intelligent manager tags them, and
**browsing is searching the pool by tag**. Applications group their files by tagging them.

Hidden files and system files still exist -- they are tags that get acted on, rather than places
with different rules.

This is the lattice's argument applied to storage, and it is worth saying why they are the same
argument rather than two tidinesses that happen to rhyme. A directory is a claim that a thing is
*in* one place, which forces a single answer to a question that usually has several: is this
screenshot mine, or the project's, or last Tuesday's, or the one I sent to somebody? Filing makes
you choose, and the choice is wrong for every use except the one you had in mind while making it.
A tag is a property of the thing, so it survives being copied, moved, converted and passed on --
which is also, not incidentally, why permission is tagged rather than filed
([`lambda/sdk/permission.ts`](../sdk/permission.ts)): the failure mode of directory-based
permission is that a copy launders it.

And the consequence for this interface, which is the reason it belongs in this document:

**The root page is the only location.** Not the main one, not the default one -- the only one.
All context comes from it. There is nowhere else to be, in the same way there is no other
directory to be in, so the surface never has to answer "where am I" and never has to offer a way
back.

Everything is always the same thing: a pool of items with properties, and a lens that decides
what you are looking at. The desktop is a lens over the lattice; the file browser is a lens over
the pool; the wiring layer is a lens over the same cards. Different lenses, one pool, no
elsewhere.

## The command palette

Pre-AI, a palette was a confession that the menus had lost: a search box over commands nobody
could find. It reads differently now, for the same reason the windows do. When the surface is one
page and the parts are atoms, there is no menu bar to hunt through, and naming the thing you want
is faster than navigating to it — which is also exactly how a person talks to a model.

It costs very little here, and that is a consequence of the design rather than luck. Because every
change is an `Operation`, a command is a name attached to one, and `lambda/core/commands.ts` is a
list rather than a subsystem. The palette, a dragged divider and an instruction from an agent are
three expressions of the same act. It also searches the atom catalogue, with the same ranking the
Reactor uses, so knowing what you want never requires knowing which drawer it is in.

## Why the hierarchy goes

The deeper reason Anomalous is built this way, and the reason Antimatter is where it gets proven:
directories, files and nested blobs are a human answer to a human problem. They exist because a
person has to be able to find something again, and sorting into a tree is how a person does that.
With a model as an equal participant, finding is not the expensive part any more. A file manager
for exploring fifty directories is solving a problem that has largely stopped being one.

What is left is small: me, you, and the hardware -- the host and its install directory. That is
the whole of the organisation that has to survive.

What becomes scarce instead is the workload. Workloads now are vast and dynamic, and the question
is not how to show data in small units but how to assemble the one arrangement that suits the work
and the person doing it. Which produces the constraint this whole design answers:

> If an operating system is going to be one contained root surface, it has to be adjustable to you.

Not adjustable as a preference screen is adjustable. Adjustable as the primary way it is used. A
single surface that someone else arranged is worse than windows, not better; one that assembles
around the work is the point of giving up the windows in the first place.

## Cards

A card is what a molecule looks like on the page. The data model keeps the atomic names -- atoms
bind into molecules -- and `card` is the word for the thing you actually move, because that is
what it is to use. On Anomalous an application or a game opens as a card, which is also how
anything built for a whole window stays usable: a card can go **full screen**.

Full screen is a view of the page rather than a change to it. The card keeps its place and its
size, so leaving full screen needs nothing remembered, and `focused` is cleared automatically if
the card it names stops existing -- otherwise the surface is filled with nothing and there is no
way back.

### Layout cards

A card can hold a region of its own. That is what lets a dashboard house other dashboards, and it
is why the recursion runs through the card and not only through the cell tree: on the page the
card is the unit you move, so a card holding a split has to move as one thing.

It costs almost nothing, because every traversal descends into it. A cell inside a layout card is
an ordinary cell -- found by id, split, resized, dropped into -- with no code anywhere that knows
it is nested. The one thing that needed saying out loud is that such a card is complete without
atoms: its region is its content.

## Docking

The page is the default and splitting is the other gesture, not the starting state: you get a grid
by dragging a card against an edge. Both readings of the brief are therefore live at once, and
neither is a mode you switch into.

The hard part is not the splitting, it is making the detection feel right -- the common complaint
about IDEs, where drop targets "always feel off", is nearly always one bug wearing different
clothes. The zone under the pointer gets recomputed from scratch on every move, so a pointer near
a boundary flickers between two answers and the preview strobes; hand tremor becomes a decision.
`lambda/core/docking.ts` answers it with hysteresis and is kept pure and tested for exactly that
reason: a zone already chosen is harder to leave than it was to enter, so there is a dead band
where nothing changes. The other half is showing the result before the drop, so that letting go is
never a guess.

## The root page is the only page

Said plainly, because everything else follows from it and it is the thing easiest to drift away
from: there is one page. Not a default page with others behind it, and not a page per task. One.
That is why the core looks and behaves like OneNote, and it is the reason the other references in
these documents are contributions rather than competitors -- each lends a part of the vision and
none of them gets to bring its own navigation model along.

The test for anything proposed here is whether it adds a second surface. If it does, it is wrong,
however convenient. What look like exceptions are not:

**Arrangements** (`lambda/core/library.ts`) are saved states of the one page, not other pages. The
overview borrows the gesture Linux desktops already have, because you recognise an arrangement by
its shape long before you remember its name, so each one is drawn rather than listed -- a
schematic, which is both far cheaper than a dozen live miniatures and better at the job. Opening
one loads it into the root page. Nothing is ever beside anything else.

**Full screen** is a view of the page. The card keeps its place.

**The idle view** draws over the page without touching it.

## Idle: the page as an always-on display

**Scope: universal in intent, application in form.** On Anomalous this is the desktop going
quiet, which is what an always-on display is. Here it is an application drawing a screensaver
inside its own window, which is a slightly odd thing for an application to do -- it is here
because this is where the idea is being developed, not because Antimatter needed one.

On Anomalous the page is the desktop, so in Antimatter -- where it is a window -- the same thing
becomes a screensaver. The reference is Android's AOD, and what that does is worth copying
exactly:

- Almost nothing is lit. The page stays, at a few percent, so your own arrangement is
  recognisable without being readable.
- The time is the content, not an overlay on content. Beneath it, whose surface this is: the
  desktop user on Anomalous, a placeholder in Antimatter, which has no notion of a person at all.
- It drifts. A desktop left on overnight burns the same pixels for eight hours otherwise, and the
  few pixels an always-on display lights are the worst case for that. The identity ring turns
  slowly for the same reason, and because one moving thing is the difference between a display
  that is idle and one that looks broken.

It draws over the page and never changes it, so coming back needs nothing restored.

## A note on the build

**Scope: application.** A build trap of this repository, not a property of the design.

Lambda lives outside `renderer/src`, which is the only place Tailwind was told to look. Until that
was fixed, every class Tailwind has to generate -- every arbitrary value, `text-[18vh]`,
`w-[280px]`, `z-[90]` -- was silently absent from the stylesheet, and the ones that worked did so
only because the same string happened to appear in the other interface. The markup looks correct
while this is happening, which is what makes it worth writing down: anything added outside
`renderer/src` and `lambda/` needs the same entry in `tailwind.config.js`.

## A window is a node

The shortest statement of the thesis, and worth keeping at the top of anyone's mind while working
on this:

> Windows essentially = nodes.

Windows did not get better. They stopped being containers to manage and became things you place
and join -- the way a node editor in a game engine works, where the surface is flat and unbounded
and the structure is whatever you connect. The page is blank, you drag what you need onto it, and
pieces snap together into assemblies. Mac OS X's Dashboard supplies the widget, a monitoring
dashboard supplies the density, OneNote supplies the surface. None of them supplies a window.

### The words

The generic terms map cleanly, and this is the mapping to use:

| Said generically | Here | What it is |
| --- | --- | --- |
| node, window, widget, card | **Molecule** | the thing you drag; one card |
| the pieces inside it | **Atom** | one indivisible piece of interface |
| cluster, group | **Molecule**, again | cards snapped together *are* one card |
| the surface, canvas, board | **Lattice** | the page, and the document behind it |
| region, pane | **Cell** | a division of the page |
| the drawer you drag from | **Reactor** | the catalogue |

The third row is the one that pays. A molecule was already defined as "atoms bound into a unit
that moves and saves as one", which is exactly what a cluster is, so snapping needed no new
concept -- only a gesture for one the model already had. Two single-atom cards snapped side by
side are one two-atom molecule arranged in columns.

### The three ways to assemble, and when each is right

**Snap** two cards together and they become a cluster. Quick, loose, and the common case: you
dragged one thing next to another because they belong together. A cluster arranges itself by one
rule, so it makes rows, columns and grids -- not arbitrary shapes.

Snap is a **mode, and it is off by default**. The two gestures want opposite things: placing a
card freely means putting it exactly where you let go, and snapping means the surface overriding
that. Having the second happen unasked, in the middle of the first, is how a surface earns a
reputation for fighting you. A DAW makes the same choice for the same reason and puts the switch
where its state is visible.

**A layout card** holds a region of its own and can nest splits to any depth. Deliberate and
exact, and the answer whenever a cluster is not enough: an L, a sidebar inside a panel, a
dashboard inside a dashboard.

**Dock** a card hard against an edge and the region divides, the way an OS or an IDE divides. The
familiar gesture, kept because it is familiar, and available anywhere rather than only at the top
level -- which is what lets complicated shapes get built on a surface that is otherwise a page.

They are not three implementations of one idea. Snapping joins cards, docking divides regions, and
a layout card is a card that contains regions. The page is what makes all three live together.

## Fences: a region that sorts itself

**Scope: universal. Partly built.** Stardock's Fences, on Windows XP, and worth taking seriously
rather than treating as nostalgia: it is the only mainstream attempt to make a desktop organise
itself that people actually kept using. Labelled translucent areas on the desktop, holding things,
sorting them, rolled up when you do not need them, hidden entirely with a double-click.

A programmer wants a group of widgets that can be organised, sorted, listed and grouped. That is
the request, and the first thing to check -- per compression, below -- is whether the model
already has it.

Mostly, it does. A **layout card** is a card that holds a region of its own, it has a title, it
moves and saves as one thing, and the region inside can be a tile with an arrangement. That is a
fence: a named container on the page holding other things in an arrangement. Nothing new is
needed for the container itself.

What is missing is the part that makes a fence a fence rather than a box:

- **A region that arranges itself by a rule.** Today an arrangement says *how* things are laid out
  -- stack, columns, grid, honeycomb -- but not *which* things, or in what order. A fence wants a
  rule: sort by name, by when it was last touched, by what it is; group by package, by kind, by
  tag. The cards inside stop being placed and start being *selected*, which is the same move the
  whole system makes everywhere else -- describe the whole, derive the particular.
- **Rolling up.** A fence you can collapse to its title bar and expand again. A card can already
  go full screen; it cannot yet go the other way.
- **Clearing the surface.** Fences' double-click-to-hide-everything, which is the fastest way
  anyone has built to get a desktop out of the way without losing it.

The rule is the interesting one and the other two are small. It also has an obvious second
reader: a rule is something an agent can write. "Group these by the package they came from" is a
sentence, and a sentence that resolves to a rule is a fence somebody got without arranging
anything.

## Compression

**Scope: universal.** The goal under all of this, and the one to measure a control against.

Nearly every control in a current interface was designed for a person or for a program, and
almost none were designed for both. A file dialog is for a person; a path argument is for a
program. A preferences pane is for a person; a config file is for a program. A toolbar is for a
person; an API is for a program. Where an interface serves both, it usually does it by having two
of everything, and then the two drift.

Now that AI is the other half of the equation rather than a feature inside one half, having two of
everything is not a compromise, it is a defect. So the work is to **take the controls that exist,
work out what they were actually for, and compress them into one thing that both halves can
use**. An atom is the first example of it: an id, a title, a description, keywords, a schema --
that is a catalogue entry a person can search and a tool definition a model can call, and it is
one object, not two views of one.

The analogy is functional programming, and Haskell specifically. The shift there was to stop
writing code that walks over individual units and start describing the whole: you say what the
collection becomes, not how to visit each element, and everything gets smaller and more composable
at once. **This is the same move, applied to interface and to data.** Not fifty controls for fifty
units -- a description of the whole, from which the particular is derived when something needs it.

That is why the vocabulary is small and why it keeps being possible to say "this already exists".
Snapping needed no new concept because a cluster was already a molecule. Properties need no new
concept because an atom already declares a schema. A page tab needed no new concept because a
saved arrangement already is one. When the model is compressed properly, new features keep turning
out to be the old model used honestly -- and when a proposal needs a genuinely new concept, that
is the signal to check whether the model is wrong rather than to add the concept.

## Everything becomes context

**Scope: desktop.** Where this ends up, and the reason the universal parts are shaped as they
are. Nothing in this section is built.

The far end of this, on Anomalous: there are no folders. One root directory, and things are
tagged -- install, admin, user -- rather than filed. Which is the same move, made on storage, that
the lattice makes on the interface, and the analogy for it is the one from programming:

> Like going from old school to functional. We're going functional in nature.

Place stops being identity. A file is not "the thing at this path" any more than a card is "the
thing in this window"; both are described by what they are and found by asking. Hierarchy was how
you narrowed a search by hand, and narrowing by hand is the part that stopped being necessary.

This interface already works that way, which is a good sign rather than a coincidence. An atom
declares keywords and a category and is found by ranking, not by being in the right menu. An
arrangement is searched, not filed. Nothing in `lambda/core` has a path in it.
