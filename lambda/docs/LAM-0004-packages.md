# LAM-0004: Packages, modules, and composition

> **Scope: desktop**, except where marked. Almost none of this is built. It is written down now
> because the universal parts of Lambda have to be designed with it in mind rather than retrofitted
> to it. See [LAM-0000](LAM-0000-scope.md).

This is the system kit: what an application *is* on Anomalous, and what a developer writes.

## Programmers stop making interfaces

Start here, because everything else follows from it.

You do not launch an executable that opens a system window and renders its contents into it. That
was a human arrangement, made when the only party reading a screen was a person, and it is the
thing being retired. Look at what GIMP already is: a main content area, a tool sidebar, a layers
box. Those are *already* separate windows. The application was always a collection of parts, and
the single-window-per-program idea was a packaging decision that stopped being necessary.

So on Anomalous a program is a **collection of decoupled modules**, and each module usually
exposes a card interface. Usually, not always -- some override part of the top bar, some hook the
surface itself. The author declares what each module is and what it exposes. The author does not
lay out an application, because there is no application-shaped hole to lay out.

That is the sentence to keep: **programmers no longer create interfaces.** They create modules
that expose functionality, and the surface -- with the person and the agent both arranging it --
makes the interface. Which is also why the menus here are minimal but dynamic
([LAM-0003](LAM-0003-controls.md)): a menu assembled from what is actually present cannot be
written in advance by anybody.

This is the same change Haskell made to Java's idea of data, which is the analogy that keeps
coming back and is worth taking literally. Not fifty individual units each carrying its own
scaffolding -- a description of the whole, from which the particular is derived when something
needs it. See the note on compression in [LAM-0001](LAM-0001-the-lattice.md).

It also goes hand in hand with **Forge**, the version control system being built for Anomalous. If
a program is a set of units of functionality rather than one artefact, then the thing that
versions, ships and reconciles it has to think in those units too. A VCS that only understands
whole repositories is the same mistake as an operating system that only understands whole
applications.

## The kit, and the pieces

The clearest way in is a Lego kit.

You buy a kit that builds a flower. It arrives as a box of pieces and a set of instructions.
Follow the instructions and you get the flower -- which is what most people want, most of the
time, and there is nothing second-rate about wanting it. But **the pieces are the actual
product.** Nobody thinks the flower is what they bought. The pieces come apart, and a section of
the flower can be wired into a different kit entirely.

That is the model, exactly:

- A package ships **pieces** -- units of functionality -- and **instructions**, which here are
  prewired arrangements.
- Follow the instructions and you get the desktop the authors intended, working, on the first
  run.
- Take a section out and wire it into another kit and that is **the expected advanced path**, not
  a hack somebody got away with.

Two other analogies say the same thing from different directions, and each contributes something
the Lego one does not:

- **A DAW and its plugins.** Applications are the plugins; the operating system is the host. No
  VST ships its own window manager, decides what else you may run beside it, or owns the
  transport. It exposes what it does and the host decides how that appears and what it is wired
  to. Nobody finds this strange in audio, and nobody would accept the alternative there.
- **SnapLogic.** A library is not a bag of code you link against, it is a library of
  *functionality that can be connected*, where the units are the interesting part and the wiring
  is the work. ([snaplogic.com/products](https://www.snaplogic.com/products))
- **Unreal's Blueprint**, for what shipping instructions looks like when it is done well: a graph
  somebody else prewired, which works on arrival and can be opened and changed.

### So "application" stops being a useful word

On Anomalous there is no such thing as an application, and this is not a renaming. A piece is
a **functionality block** -- something like *export model with texture* -- which is a verb and a
shape, not a window with a name on it.

The consequence worth stating plainly: **a block need not have a view at all.** *Export model
with texture* is useful with no interface whatsoever, because the thing most likely to call it is
not a person. Most interaction on Anomalous is through the agent; the terminal and the views are
there for when somebody wants their hands on it directly, which is a real requirement and not the
common case.

This is why the manifest separates **what a block can do** from **how it appears**, and why the
second half is optional. A kit of blocks with no views is a perfectly good package, and a kit
whose views are all shipped arrangements over somebody else's blocks is one too.

## Programs are shape expansions

The deepest version of the argument, and the one that makes "application" look like a historical
accident rather than a category.

Data for a model is not individual values, it is groupings -- shapes. Code that operates on
shapes composes the way functions over types compose, which is why the Haskell comparison keeps
being the useful one. Against that, a *program* -- a fixed executable with an entry point, its own
window, and a boundary nobody may cross -- is a strange object. It is a shape somebody sealed.

So: **a program is a shape expansion.** It extends what the system can express, and the right
question to ask of one is not "what does it do when you run it" but "what can be said once it is
installed that could not be said before".

### Which means a package should ship knowledge, not only code

Nobody expects a model to have trained on everything. It will not know this package, because the
package did not exist at the cutoff -- and that is the ordinary case, not an edge case, since the
whole point of installing something is that it is new.

So a package ships a **Pensieve database of definitions** alongside its blocks: what its shapes
are, what its verbs mean, what its ports carry, what the words it uses mean in its own domain.
Installing a package *expands* the agent that will be driving it, post-cutoff, without anybody
retraining anything.

This is the piece that makes the rest work. An agent asked to wire *export model with texture*
into an engine's import has to know what a texture is in that package's terms, which of its
outputs is the one meant, and what it will refuse. That knowledge belongs to the package, travels
with it, and is versioned with it -- it cannot live in the model, because the model shipped first.

It is also the honest account of what documentation is for in a system where the main reader is
a program: not prose to be found and read by a person who already suspects the answer, but
definitions loaded when the thing they define arrives.

> **Scope: desktop. Not built.** Pensieve is a separate project and the shape of the bundle it
> would ship is not settled. Noted here as the hook, because the manifest has to leave room for
> it rather than have it bolted on later.

### Data was a filing problem, and the filing was for us

The thing that made "application" necessary was that data had to be organised, and organising it
was work only a person could do. Folders, formats, import, export: a century of interface design
is the overhead of a human being the only one who could tell what a pile of bytes was.

That is no longer true, and it changes what a package is for. Data is **shapes** — what a thing
is, what it gives, what it takes — and those three answers are enough for a person, an agent or
another program to use something without being told which application made it. The apple
question, not the list of what an apple is made of: what is it, what does it give me, how do I
use it somewhere else.

[LAM-0011](LAM-0011-programs-are-shapes.md) is the long version, including why this has to be
the security model as well.

## An application is a package of modules

The model is the one phones already use, and the one desktops never adopted. An application is not
a program that owns a window and fills it with controls. It is a **package**: a collection of
modules that each expose something, installed from a store or from a download, and that is the
whole of it.

So there is no "GIMP window". There is a Reactor entry called GIMP, and opening it gives you two
kinds of thing:

- **The views GIMP ships.** Default arrangements its authors built, because they know what photo
  editing looks like better than you do on your first day. Choosing one restores that arrangement
  to the surface. This is the closest thing to "launching the application", and it is a layout
  being restored rather than a process being given a screen.
- **GIMP's modules, one at a time.** The tool palette. The canvas. The layers list. The
  histogram. Each is an atom you can place yourself, on whatever page you want, next to anything
  else -- a page called "Photo editing" that holds GIMP's canvas, your reference images, and the
  notes you keep while you work.

The second is the point. The first is the courtesy.

Install Unreal and Photoshop and you do not get two programs to launch. You get an Unreal entry
and a Photoshop entry, and underneath each, the functionality that package provides: drag out
Unreal's scene graph, Photoshop's layers, whichever pieces the work in front of you needs.

### Views rotate around the main one

**Scope: desktop. Partly built.** A card is not a fixed size in a fixed place. It expands into a
view, and views rotate around whichever one is currently the main one -- which is what the stage
and its split and picture-in-picture modes are the beginning of ([LAM-0005](LAM-0005-the-dock.md)).

The default is always the **free desktop**, and it is the substrate rather than one option among
several: docking, tiling, splits and fences are extensions that run inside free mode, not
alternatives to it ([LAM-0001](LAM-0001-the-lattice.md)). Every arrangement is something you
opted into, including the ones that shipped in the box.

### Not every module is a card

Most are. Some are not, and the exceptions are where the surface earns its keep:

- **Top bar contributions.** A module can put actions in the bar, the way a Mac has always let
  programs put things in the menu bar. The bar is always available in both products, so this is
  how a package says "this action is worth having wherever you are".
- **Modules that hook the surface itself.** The backdrop behind the page is not a wallpaper, it
  is a surface. When it is not showing the idle display, a module can have it: live reports,
  real-time agent output, whatever wants to be ambient rather than attended to.

  **No space is wasted.** That is the rule the second case comes from, and it is a real departure
  -- a desktop background has been decorative for forty years, and there is no reason for the
  largest continuously visible region of a screen to be the least informative one.

### The tabs already exist

**Scope: universal.** "A page tab called Photo editing", "a new root page called 3D work" -- those
are saved arrangements, which Lambda has. LAM-0001 argues that the root page is the only page, and
that still holds: there is one surface, and an arrangement is a way of *dressing* it, not a second
one to switch to. A tab is a saved dressing with a name. Nothing new is needed, which is a good
sign about both ideas.

## Modules compose, because the file menu is over

Here is the part that is actually new.

An application has always had to guess, at the time it was written, every way you might want to
get data out of it: a File menu, an export dialog, a format list, a plugin API if its authors were
generous. Every one of those is a developer predicting a workflow years in advance, and the
prediction is usually wrong, which is why people have scripts.

Prediction is not necessary any more. **AI does the low-level work**, and on Anomalous it is at
the kernel, not bolted on top. So a developer does not ship an export menu. A developer **exposes
an export node on a card**, and that node connects to something else -- Autodesk's output into
Blender, Photoshop's layers into a 3D material, whatever the person in front of it wants. The
developer declares what the module can give and what it will take. The connecting is not their
problem, and it is not the user's problem either: the kernel knows what is flowing, can convert,
can explain, and can refuse.

That makes AI two things at once here, and they are easy to confuse. It is how context is
gathered, which is the obvious one. It is also **how programs link together**, which is the one
worth building an operating system around.

The reference implementation to beat is the stringboard proof of concept.

### Node graphs, for people who are not us

So this is a node editor. It must not look like one.

Node graphs are developer tools and they look like it: hairballs of bezier curves, a hundred
sockets, zoom levels, a minimap. They are excellent for people who already understand the graph
and intolerable for everyone else. The visual language in LAM-0002 -- professional, quiet, flat,
geometric -- is the right register for this, and it is deliberately not the register of a node
editor.

Which means the work is simplification, not decoration: fewer visible connections, defaults that
are already correct, the graph showing what is connected rather than every connection that could
exist, and the ability to not look at the graph at all and still have things work. Prettying it up
is not the job. Making it legible to someone who does not know what a node is -- that is the job.

And it has to survive the hardware. A workflow that only works with a mouse on a wide screen is a
developer tool with better colours. **Touch, wide screens, small screens** -- a connection you can
make with a finger on a tablet is a connection anybody can make, and designing for that is what
forces the simplification to be real rather than cosmetic.

## Permission is enforced along the whole chain

The most important constraint in this document, and the one that decides whether any of the rest
is responsible or reckless.

The moment one vendor's module can hand data to another vendor's module, and an agent can make
that connection on your behalf, "is this allowed" stops being a question with one answer in one
place. It has to be enforceable at **every link in the chain**, because each link is a different
question:

- **What a module may expose.** Declared by the package, checked by the host. A module cannot
  offer what it was not granted.
- **What may leave it.** An export node is a hole in an application's side. What goes through it
  is the host's business, not only the author's.
- **What may flow between two modules.** The interesting one, because neither vendor knows about
  the other. Photoshop's authors never agreed to hand anything to Unreal; the person did, and the
  host is what makes that specific, revocable and visible.
- **What the data itself permits.** Tagged rather than filed
  ([LAM-0001](LAM-0001-the-lattice.md)), so a classification travels with the thing instead of
  being a property of the folder it was sitting in.
- **What an agent may do unattended.** Different from what the person may do, and the difference
  is the point.

**One model covers both actors.** An agent connecting two modules and a person dragging a wire
between them are the same operation, so they go through the same check -- not a user permission
system with an AI exception bolted beside it. That is the compression principle applied where it
matters most: two permission systems drift, and the gap between them is where the incident
happens.

It is also why the order of work below is not negotiable. Composition without this is a system
that cheerfully moves anything anywhere on the say-so of a model, and nobody should ship that.

## Every application has a host, and Antimatter is one

This is why the work happens here rather than waiting.

On Anomalous every application runs under a host. Antimatter *is* a host -- it has packages
(plugins), modules (tool windows), a surface, a bar, a background, and now a card that can hold
something it did not draw. Which means most of what is described in this document can be
prototyped here, as an application, with real modules and real users, and then refined when it
runs as a program under global Anomalous.

That is the whole argument for building Lambda inside Antimatter instead of starting clean in the
operating system: the shapes get tested against something real, by somebody using it daily, long
before anything depends on them. The parts that cannot be tested here are marked application or
desktop scope in [LAM-0000](LAM-0000-scope.md) -- and the list of those is shorter than it looks.

## An entry is a dynamic unit

A package in the launcher is not an icon that starts something. It answers the two questions
above at two ends, by two gestures:

- **Drag it onto the surface** and you get the whole thing in its default view, working on
  arrival. Somebody who wants Antimatter wants Antimatter.
- **Open it** and you get what it exposes, piece by piece, with its layouts beside them.

A **shipped layout** is the developer's arrangement: configured, tagged, pieces placed and
often already wired. The traditional Antimatter — rail, transcript, composer — is one of these
rather than a privileged mode, which is the whole argument of this document arriving from the
other side: the developer's arrangement is an opinion about how to arrange the kit, usually a
good one, and still only one. A **user layout** is yours, saved under the same entry for when
none of theirs suit.

Which forces the ordering to be honest. **The default view of a package is its pieces**, and the
assembled application is a layout you can take. A kit whose default is the glued-together model
is not a kit, whatever the manifest says.

## Order of work

**ABI first, then permissions, then composition.** The ABI is at beta. Permissions are next, and
they are a prerequisite rather than a companion, for the reasons above: the moment one vendor's
module can hand data to another vendor's module, the question of what is allowed to flow where
stops being theoretical, and it has to be answerable at every link rather than once at the edge.
Composition -- the Blender case -- is the last system built on Anomalous, and it should be,
because it is the one that assumes both of the others already work.
