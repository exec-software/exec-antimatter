# HAZ-0001: The lattice

Hazmat is Antimatter's next interface, and the prototype of Anomalous's desktop layer. It is
developed beside the current interface, never on top of it: the legacy shell is untouched, and
either one can restore the other from its own settings.

This document defines the model. The model is the deliverable — the React in `hazmat/ui` is one
renderer of it, and the one that gets promoted to Antimatter Next and then to Anomalous is the
document format and its operations, not the components.

## Why not a window manager

The premise is that AI changed what an interface is for. A desktop built before it assumes a
person goes and finds information: menus to hunt through, windows to arrange, a file manager to
browse. Most of that machinery exists to help someone *locate* things. When an agent can retrieve
and assemble what you need, the scarce resource stops being navigation and becomes **presentation**
— what is on screen, in what form, next to what else.

So Hazmat has no windows to manage and no menus to hunt. It has one surface, and everything that
was a menu entry, a page, a panel or a gauge becomes a thing you can put on it.

The ancestor is the Mac OS X Dashboard: search for a widget, put it where you want it, make the
space yours. What Dashboard never had was a second user. Hazmat's surface has to be equally usable
by a person dragging with a mouse and by a model asked to "show me the three GPUs and the queue
beside the chat" — which means the arrangement cannot live in component state. It has to be a
document.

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
`applyOperation(lattice, operation)` in `hazmat/core/operations.ts`. Pure, total, and returning
either a new lattice or a refusal with a reason.

Nothing may mutate a lattice any other way. This is the rule that keeps the second user real: if
dragging took a shortcut through component state, the agent's view of the arrangement would drift
from what is on screen the first time someone used a mouse, and every feature after that would
have to be built twice. One path also means undo is a stack of documents, a preset is a document,
and what an agent is told is on screen is what is on screen, by construction.

## What is not decided here

- **The atom catalogue.** Which parts of Antimatter become atoms, and in what order, is a
  migration, not a design. `hazmat/core/registry.ts` adapts the existing `ToolWindowDef` plugins
  so the current panels arrive as atoms without being rewritten.
- **Theming.** Hazmat uses the existing tokens for now; looking different is not the point of it.
- **Anomalous packaging.** The document format is deliberately plain data with no React, no DOM
  and no Node in `hazmat/core`, so Antimatter Next can read it from Matrix. Nothing more about
  the ABI is assumed here.
