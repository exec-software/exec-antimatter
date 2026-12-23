# LAM-0000: Scope

Read this first. It is the shortest document here and it decides how to read the rest.

Lambda is being designed in two places at once. It is a user interface for **Antimatter**, an
application running as a guest on somebody's Linux, Windows or macOS desktop. It is also the
design for **Anomalous**'s desktop layer, where there is no host, no guest, and no desktop
underneath -- where this *is* the desktop, and where the theme is enforced natively across every
application rather than applied to one.

Those are not the same problem, and the differences are not details. An application cannot make
another application's window obey it. A desktop layer can, and must. An application borrows a
window and has to be a good guest inside it. A desktop layer has no window to borrow. An
application can be quit when it misbehaves; the surface that is the operating system cannot.

So every section in this folder is one of three things, and says which:

**Scope: universal** -- true in both, and the actual design. The lattice, cards, snapping,
docking, layout cards, the stage, the art direction, the glyphs, the controls. This is what gets
promoted to Anomalous via Antimatter Next, and it is where the thinking should go.

**Scope: application** -- true only while this runs as a guest. The window frame and its controls,
the switch back to the current interface, the developer flag in Settings, how arrangements are
stored, the Tailwind build trap, and every compromise forced by the fact that Antimatter's
existing panels were written for a different interface. None of this survives the promotion, and
none of it should grow features.

**Scope: desktop** -- true only once this is the operating system. Applications opening as cards,
the host's list of system tools, one root directory with tags instead of folders, the theme
applying to things this codebase did not draw, and what an application is allowed to do to the
surface it is running on. Mostly not built. Written down so that the universal parts are designed
with it in mind rather than retrofitted to it.

## Why mark it at all

Because the failure mode is specific and it is expensive: a compromise made for the host gets
mistaken for the design, and ships to the desktop where it makes no sense. The window controls in
the bar are the clean example. On a host they are necessary and the bar is the honest place for
them. On Anomalous they are meaningless -- there is nothing to minimise, because the surface is
not in a window, it *is* the window. If that had been written down as "the bar has window
controls" rather than "the bar is the frame, when there is a frame", it would have been promoted
as a feature and then puzzled over.

The mirror failure is just as expensive: an idea that only makes sense as an operating system
gets built into an application that cannot honour it, and the application ends up lying. Lambda
cannot enforce its theme on Antimatter's existing panels. It adapts them, they keep their own
chrome, and that is visibly imperfect -- see the note in LAM-0002. On Anomalous the same idea is
not a compromise at all, because there the theme is the system's and an application does not get
to opt out. Same design, different power, and only one of them can deliver on it today.

## Keeping the notes

All of it stays, including the parts that turned out wrong, and especially the reasoning. These
documents are not a specification -- the code is the specification, and it is checked. They are
the record of why, which is the part that cannot be recovered by reading the code later, and the
part a second pair of hands needs most when this is ported rather than rewritten.
