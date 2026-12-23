# LAM-0011 — Programs are shapes, and the system is a harness

> **Scope: desktop**, with the parts Antimatter can mirror marked **scope: application**. This is
> the architecture document for how programs work and are laid out on Anomalous, and for what
> Lambda does here so that the two are the same idea at two sizes. See
> [LAM-0000](LAM-0000-scope.md).

## The size of the change

A C programmer and a Haskell programmer are not doing the same job in different syntax. One is
telling a machine the order to do things in; the other is saying what things *are* and letting
composition do the rest. Moving between them is not a refactor, it is a change of what the unit
of thought is.

The shift here is that size, and in the same direction. Today an operating system's unit of
thought is the **program**: a fixed executable with an entry point, a window it owns, a
boundary nobody may cross, and a file format it defends. You install it, you run it, it fills a
screen, and whatever it can do that you want done somewhere else is a feature request.

Anomalous's unit of thought is the **shape**. A program is not a thing you run. It is a shape
expansion: it extends what the system can say, and the question worth asking of one is not
*what does it do when I launch it* but *what can be said once it is installed that could not be
said before* ([LAM-0004](LAM-0004-packages.md)).

The system, then, is not a place programs live. It is a **harness**: the thing that holds
functionality, hands it to whoever asked, and checks at every step that they were allowed to
ask. Programs expose functionality — *export this through that* — and what sits behind the
export is a node, connectable to other nodes, the way a Blueprint or a Scratch block is
connectable. Snaplogic for the whole machine.

## Data was a filing problem, and the filing was for us

The thing that made the old unit of thought necessary was that **data had to be organised**, and
organising it was work only a person could do. Folders, formats, import, export, "save as" — a
century of interface design is the overhead of a human being the only one who could tell what a
pile of bytes was.

That stopped being true. With agents in the loop as co-partners rather than as a feature inside
one of the windows, the organising is no longer the point of the system. Naming, foldering,
converting, remembering where you put it: that is a human coping strategy for a machine that
could not tell an invoice from a photograph, and it is not infrastructure.

What replaces it is **shape**. Data is shapes. A shape says what a thing *is*, what it *gives*,
and what it will *take* — and those three answers are enough for a person, an agent or another
program to use it without being told where it came from or what wrote it.

The apple is the whole of the argument. You do not want the list of the things an apple is made
of. You want to know:

- **What is an apple?** — its shape, which is how anything recognises it.
- **What does an apple give me?** — its ports out. Sweetness, seeds, a thing to throw.
- **How do I use this apple somewhere else?** — its ports in, and what will accept them.

Nothing in those three questions is about the file the apple came in, the application that
produced it, or the folder it was in. Those were facts about our filing system, not about the
apple. And people are already learning to think this way, because they have spent two years
asking a model for an outcome rather than operating a tool to produce it.

> This is why `does` on a block is load-bearing rather than decoration, and why a package ships
> definitions. The most likely reader of a shape is a model that has never seen this package —
> it was installed after the model shipped, which is the ordinary case. See
> [LAM-0004](LAM-0004-packages.md).

## What this makes a program look like

An entry in the Reactor is **a dynamic unit**, not an icon that launches something.

**Drag it onto the desktop** and you get the whole program in its default view, launched
efficiently and working on arrival. That is the one-gesture path, and it has to exist, because
somebody who wants Antimatter wants Antimatter.

**Click it** and you get the program opened up: the functionality it exposes, piece by piece —
at least every piece that offers a widget, which is what the scene graph is for. This is not an
"advanced mode". It is the same unit, answered at the other end: *what can I use* rather than
*what can I run* .

Neither is the degenerate case of the other. The thing that makes them one unit rather than two
features is that both are reading the same declaration.

### Layouts belong to the entry

Click an entry and the layouts it offers are part of what you see.

A **shipped layout** is one the developer made: a configured view, tagged, with the pieces
placed and in many cases the connections already made. If we decide Anomalous should offer a
traditional Antimatter — the one tested here, rail and transcript and composer, looking like an
application from before — then that is a shipped layout, not a privileged mode. An IDE would
ship one for editing and another for debugging, the second with free-floating widgets and the
wiring between them done.

A **user layout** is one you made, saved under the same entry. When none of the shipped ones
suit, you build it: by hand, with the node editor, or through the NIL APIs the system provides.

The point of filing both under the entry is that the developer's arrangement stops being the
application and starts being *an opinion about how to arrange it* — a good one, usually, and
still only one. Which is exactly what the kit argument in [LAM-0004](LAM-0004-packages.md) says,
arriving from the other side.

### A workspace is a testbench

A virtual desktop is not a place to put windows. It is a **testbench**: somewhere you assemble a
workflow out of whatever is installed — whole program molecules where that is what you want,
single pieces pulled out of other applications where it is not — and the assembly is the work
product, savable, shippable and inspectable like anything else.

## Why this has to be the security model too

The reason this is architecture rather than decoration: **if functionality moves between
programs, the boundary that used to be the process is gone.**

The old model put the wall around the program. Everything inside it was equally trusted,
everything outside equally suspect, and the result was that the only honest question a person
could be asked was whether to install it at all. One decision, made once, at the worst possible
moment to make it.

When a node from one program feeds a node in another, there is no wall left to hang that
question on. So the check moves to the edge: **every connection is a transaction, and every
transaction is authenticated, authorised and secured, the whole way down through the kernel.**
Not a sandbox around an application, but a decision about this flow, from this shape, to this
other one, for this person or agent, right now.

That is more work and it is the only arrangement that survives composition. A permission chain
that is checked at every link is what lets a kit be taken apart safely; a permission boundary
drawn round a program is what makes taking it apart impossible. See
[LAM-0004](LAM-0004-packages.md) on enforcement along the chain, and `sdk/permission.ts`.

## What Lambda does here, so the two are one idea

**Scope: application.** Antimatter cannot enforce any of this on a guest, and does not try. What
it can do is be the same shape at a smaller size, so the design is tested against something
somebody uses daily rather than argued about:

| On Anomalous | Here, today |
| --- | --- |
| A program is a shape expansion | A package of blocks ([LAM-0004](LAM-0004-packages.md)) |
| Exposed functionality | Atoms, with declared ports |
| Nodes wired between programs | The wiring layer ([LAM-0008](LAM-0008-wiring.md)) |
| Drag an entry: the whole program, default view | Drag a package: its default shipped view |
| Click an entry: the pieces it exposes | Open a package: its blocks |
| Shipped layouts, tagged, by the developer | `views` on a package |
| User layouts saved under the entry | Saved arrangements |
| The testbench | An arrangement on the shelf |
| Authorisation at every link | `core/policy.ts`, `core/control.ts` |

And the one change that makes the ordering honest: **Antimatter's own default view is the
pieces, loose on the desktop.** The assembled application is a shipped layout you can take, not
the thing you get unless you ask otherwise. A kit whose default is the glued-together model is
not a kit, whatever the manifest says.

## Open

- Tags on shipped layouts are not a free-text label. What the vocabulary is — *editing*,
  *debugging*, *presenting* — and whether a layout can declare more than one, is unsettled.
- A user layout saved under an entry has to survive the package being updated. What happens when
  a shipped block it placed is gone in the new version is not decided.
- The node editor is specified ([LAM-0008](LAM-0008-wiring.md)) and the NIL API for building a
  layout is not.
- Whether a testbench can be published — a workflow as a shippable artefact, with its own
  permissions — is the obvious next question and is not answered here.
