# HAZ-0004: Packages, modules, and composition

> **Scope: desktop**, except where marked. Almost none of this is built. It is written down now
> because the universal parts of Hazmat have to be designed with it in mind rather than retrofitted
> to it. See [HAZ-0000](HAZ-0000-scope.md).

This is the system kit: what an application *is* on Anomalous, and what a developer writes.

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

## Order of work

**ABI first, then permissions, then composition.** The ABI is at beta. Permissions are next, and
they are a prerequisite rather than a companion: the moment one vendor's module can hand data to
another vendor's module, the question of what is allowed to flow where stops being theoretical.
Composition -- the Blender case -- is the last system built on Anomalous, and it should be,
because it is the one that assumes both of the others already work.
