# HAZ-0004: Packages, modules, and composition

> **Scope: desktop**, except where marked. Almost none of this is built. It is written down now
> because the universal parts of Hazmat have to be designed with it in mind rather than retrofitted
> to it. See [HAZ-0000](HAZ-0000-scope.md).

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
([HAZ-0003](HAZ-0003-controls.md)): a menu assembled from what is actually present cannot be
written in advance by anybody.

This is the same change Haskell made to Java's idea of data, which is the analogy that keeps
coming back and is worth taking literally. Not fifty individual units each carrying its own
scaffolding -- a description of the whole, from which the particular is derived when something
needs it. See the note on compression in [HAZ-0001](HAZ-0001-the-lattice.md).

It also goes hand in hand with **Forge**, the version control system being built for Anomalous. If
a program is a set of units of functionality rather than one artefact, then the thing that
versions, ships and reconciles it has to think in those units too. A VCS that only understands
whole repositories is the same mistake as an operating system that only understands whole
applications.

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
are saved arrangements, which Hazmat has. HAZ-0001 argues that the root page is the only page, and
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
and intolerable for everyone else. The visual language in HAZ-0002 -- professional, quiet, flat,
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
  ([HAZ-0001](HAZ-0001-the-lattice.md)), so a classification travels with the thing instead of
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

That is the whole argument for building Hazmat inside Antimatter instead of starting clean in the
operating system: the shapes get tested against something real, by somebody using it daily, long
before anything depends on them. The parts that cannot be tested here are marked application or
desktop scope in [HAZ-0000](HAZ-0000-scope.md) -- and the list of those is shorter than it looks.

## Order of work

**ABI first, then permissions, then composition.** The ABI is at beta. Permissions are next, and
they are a prerequisite rather than a companion, for the reasons above: the moment one vendor's
module can hand data to another vendor's module, the question of what is allowed to flow where
stops being theoretical, and it has to be answerable at every link rather than once at the edge.
Composition -- the Blender case -- is the last system built on Anomalous, and it should be,
because it is the one that assumes both of the others already work.
