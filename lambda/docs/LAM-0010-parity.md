# LAM-0010: Parity, and what it is not

> **Scope: application.** See [LAM-0000](LAM-0000-scope.md). On Anomalous there is nothing to be
> at parity with.

Lambda ships as Antimatter's default interface or it does not ship. That is a higher bar than
"the new one is nicer", and a different one from "the new one does everything the old one does
the way the old one does it" -- which would be a reimplementation, not a redesign.

This document is what the bar actually means, what is over it, and what is not. It is kept
honest by being written against the code rather than against the plan: every line below was
checked in a running install, and the ones that were not say so.

## What parity means here

**Everything the application can do stays reachable.** Not in the same place, not by the same
gesture, not necessarily drawn by the same code -- but reachable, by somebody who knows the
application and not this document. A feature that exists, is enabled, is running and cannot be
got to is worse than one that was never built: the person has no way to tell the difference
between "moved" and "broken", and they will assume broken, because that is the safer guess.

**Nothing silently does nothing.** A control that is drawn and inert, a shortcut that is
published and swallowed, a confirmation that never appears: each of these teaches the person
that the interface lies, and that lesson is not local to the thing that lied.

**The chrome is not the feature.** A sidebar is not a feature; finding a conversation is. A menu
bar is not a feature; running a plugin's action is. The reinterpretation is the point, and a
parity check that counts panels will fail a surface that did its job.

## What that ruled out, and why

Three things were tempting and are not parity:

**Drawing the old chrome inside a card.** It works, it is quick, and it ends with Lambda as a
window manager for the interface it replaces. Where the host's own markup *is* carried over --
the transcript, the composer, the sixteen screens -- it is because the markup is the
application's and redrawing it would be a second implementation free to disagree with the first.
Chrome is not markup: it is where things are, and where things are is what this is changing.

**Matching gesture for gesture.** The old interface has one place a conversation can be opened
from. Lambda has a rail, the palette, and a card you can put anywhere. That is not three times
the work; it is one list, reached three ways, and insisting on the single way would be
preserving a limitation.

**Waiting for everything.** A surface that is better at the twenty things people do hourly and
missing two they do monthly is worth testing. A surface that is missing one they do hourly is
not. The division below is drawn on that line, not on effort.

## The mechanism: one definition, two shells

Parity is checkable at all because the two shells are not two implementations. The host
(`renderer/src/App.tsx`) hands the surface a `ChatSurface`: rendered content where the logic is
hard and nobody should write it twice, data where the presentation is hard and a surface should
draw it its own way.

| Handed over | As | Why |
| --- | --- | --- |
| The conversation area | content | Transcript, tool calls, five view modes, the empty state. Thousands of lines of the application's own markup. |
| The prompt area | content | The composer, a steer waiting on a running turn, the voice panel. |
| The sixteen screens | content | Settings, Comms, Cluster, Whiteboard and the rest, each with a `leave` and an `open`. |
| The turn readout | content | Dense, numeric, several changes a second. A second telemetry display would be free to disagree with the first. |
| The conversation list | data | Titles, groups, pins, which is streaming. A list is presentation. |
| The conversation tree | content | Projects, dragging between them, the import sections. Rebuilding the filing system would be a second answer to "where is this conversation". |
| Models, workloads, the active conversation | data | Same. |
| View mode, and the modes there are | data + a setter | One setting for the host, so two transcript cards cannot disagree. |
| Rename, pin, delete | optional callbacks | Drawn only when offered: a delete button for a host with no delete teaches that the list is broken. |

The legacy shell renders the same nodes. That is not tidiness: it is what stops the two drifting,
and it is why "does Lambda have X" is usually answered by reading one file.

## Reached

Checked in a running install unless marked.

- **Conversations.** List, search, pinned first, grouped by project, rename, pin, delete --
  deleting through the application's own confirmation, not a second one.
- **The conversation itself.** Transcript, tool calls, streaming, and all five readings:
  Transcript, Atlas, Research, Code, Flow.
- **An empty conversation**, with what the application has to say about it.
- **A failed turn**, as a notice on the transcript's own card -- and every earlier failure this
  conversation collected, under Diagnostics at the foot of it.
- **What happened beside the conversation**: the panel of outputs, sources and running
  subagents, the sheet for one subagent, and the connected-chats panel. The transcript toolbar
  opens the activity panel even when the card needs to show it over the transcript.
- **Writing and sending**, with attachments, the model picker, access, folders; steering a
  running turn; the voice panel.
- **The sixteen screens**, each as a card, each still able to leave and to open another --
  the editor with the core floating over it, as it always has.
- **Projects**: created, renamed, filed into by dragging, with the imported-chat sections --
  the application's own tree, handed over whole as a card beside the light list.
- **Plugin panels** -- thirteen of them -- as atoms, each plugin a package with a default
  arrangement.
- **Plugin actions**, as commands in the palette, filed under the menu they came from -- and
  whatever a plugin draws itself, as a "Plugin strip" card set to the strip it contributes to.
- **Host navigation.** Composer model selection, setup, settings links and chat imports open
  the requested Antimatter screen on the Core. Plugin actions and the terminal shortcut open
  their tools there. A screen already in the arrangement keeps its placement.
- **Preview.** Images and web pages use the preview panel. The embedded browser gives way when
  a foreground card or overlay covers it.
- **Overlays**: first-run setup, delete confirmation, chat recovery, source loading, the restart
  dim, toasts.
- **The inference debug overlay**, on the conversation it is about.
- **Settings**, both kinds: the application's sixteenth screen, and Lambda's own.
- **Core personalization.** Right-click the Core to change its theme, backdrop and display effects.
- **The keyboard**: the palette, the Reactor, arrangements and the ring, full screen, wiring,
  undo and redo, and Escape closing what is on top.
- **Arrangements**: saved, named, described, searched, switched by chord with a switcher that
  says where you landed.

## Not ported, and why

Nothing in the list above is missing by accident. What is left is a short list of things that
were deliberately not carried across, and one that nothing installed here exercises yet.

| Not ported | What it is | Why |
| --- | --- | --- |
| Docked prompt | The composer docking to an edge of the window | Lambda's answer is that you put the card where you want it, which is the same freedom by another route. Deliberately not ported. |
| Tool windows | Dock, stripe, floating layer | Replaced, not missing: every panel is an atom and goes where you drop it. |
| Window chrome | The legacy title bar | Replaced by Lambda's bar. |

## Taking a card apart, and putting it back

The desktop is the point, and the application is one card on it. Both directions have to work,
or the first one is a trap.

**Break apart** lifts every card out of a layout card and places them where they already
appear: the split fractions are walked and mapped into the rect the card occupied, so nothing
moves. On the card, beside full screen; in the palette, "Break this card apart".

**Put together** reads the arrangement back off the cards. A straight line is passed wherever
one can go between them without crossing any, every such line at once so three columns stay
three columns, and then the same again in the other direction on each group. Cards that overlap
admit no line and become a tile, which is the honest answer -- no division describes them, and
inventing one would move them. In the palette, "Put the cards on this page together". There is
no card button for it, because the set is the page rather than the card, and a per-card button
for a page-wide action would be a lie about what it does.

Together they are one gesture with two directions: break, move nothing, gather, and you have
the card you started with -- the same region tree, the same fractions, the same rect. That is a
test, and it is also the only reason to read the layout off the geometry instead of asking.

## What opening Antimatter gives you

The pieces, loose on the page: the rail, the transcript and the composer, each its own card,
with the bar and a clock. Like an image editor that opens as a canvas, a toolbox and a layers
palette rather than as one window.

It used to be the assembled application, full screen, and that turned out to break far more than
the first impression. **Every other control in the system operates on the page underneath a
full-screen card.** Switch to the wiring layer and the bonds are drawn under it. Split a region
and the region divides under it. Nothing had failed; all of it was behind the flower -- and from
the seat of somebody using it, "a lot of the bar stopped working" is exactly the right
description of what that looks like.

So nothing is staged on open. The assembled application is still shipped and is still one
gesture away: Reactor → Antimatter → **Antimatter**, tagged *as an application*. It is one of
the developers' arrangements, offered rather than imposed, which is the whole argument of
LAM-0004 and LAM-0011.

The desk ships **wired**. Switch to the wiring layer on a fresh page and the two bonds that make
a conversation are already drawn: what you picked goes to the transcript, and what the
transcript answers goes to the composer. These are exactly the relationships the assembled card
expresses by nesting, said out loud instead -- and it means somebody who opens the wiring layer
to find out how this works finds the answer rather than an empty page.

If your saved arrangement predates this, you still have what you had. **Reactor → Antimatter →
Desk** gives you the pieces.

## Bringing a tool in without losing the page

The bar's keys are entries now, not buttons, and the rule is in LAM-0003. The part that matters
for parity: with the application full screen, clicking Settings or Commands no longer replaces
what you were looking at. It arrives as a card over the top, kept above the staged application,
and you move it where you like. In free mode it is emplaced into the page.

Dragging a key is always a floating card, wherever you drop it.

If you would rather these were a drawer, Settings → **The bar's keys** switches them to a pane
down the right. It is off by default: it is a container, which this design otherwise does not
have, and the case for one is narrow -- it takes its space from the edge, pushes nothing, and
leaves when you are done.

## Where it ships

Lambda is the default interface in **Antimatter Next**, and stays opt-in in Antimatter. The
mechanism is one line in `renderer/src/main.tsx`: `chosenShell()` reads the stored flag and
treats unset as legacy, and the edition that treats unset as Lambda is the whole of the
difference. The edition does not exist yet, so the flag ships off.

The splash is part of the product rather than scaffolding around it. It is the only screen that
does not depend on either interface working, which is what makes reverting possible when the
new one cannot show its own settings; and it is what the first second and a half of a launch
looks like either way. In development it asks and remembers the answer. Everywhere else it is
the same screen without the question.

**The default is whatever was chosen there.** An edition decides what happens the first time,
before anyone has chosen; after that the choice is the answer, and nothing overrides it.

## The documents themselves

The rest of this folder is the design language, and it is written to be read in order by somebody
who has not seen the code:

- [LAM-0000](LAM-0000-scope.md) -- which of these decisions belong to Antimatter and which to
  Anomalous. Read first; every other document leans on it.
- [LAM-0001](LAM-0001-the-lattice.md) -- the surface and its model: atoms, molecules, lattices,
  cells, the stage.
- [LAM-0002](LAM-0002-art-direction.md) -- how it looks, and why almost nothing is in a box.
- [LAM-0003](LAM-0003-controls.md) -- the things you press, and what a tooltip is for now.
- [LAM-0004](LAM-0004-packages.md) -- how a thing arrives, and what it brings with it.
- [LAM-0005](LAM-0005-the-dock.md) -- the pane that follows focus, and the dock idea that was
  withdrawn.
- [LAM-0006](LAM-0006-hot-swap.md) -- why a module that exports a component exports nothing else.
- [LAM-0007](LAM-0007-the-harness.md) -- what an agent may do to the surface, and how that is
  checked.
- [LAM-0008](LAM-0008-wiring.md) -- cards connected to cards.
- [LAM-0009](LAM-0009-desktop-is-the-root.md) -- the desktop is the root; Antimatter is a card on
  it.
- This one -- what shipping means.
- [LAM-0011](LAM-0011-programs-are-shapes.md) -- what a program is: a shape rather than a thing
  you run, and why the system is a harness rather than a place programs live.

## Trying it

The quickest honest pass, in order, because each step leaves you somewhere the next one starts:

1. Open a conversation from the rail. Search for one. Pin it, rename it, delete one you do not
   want -- the confirmation is the application's own.
2. Read the same conversation five ways from the strip at the top of the transcript.
3. Send something. Steer it while it runs.
4. Press Ctrl-K and type what you want. Press Escape.
5. Press Ctrl-O and drop a panel on the page. Drag it somewhere. Press Ctrl-Shift-F to take it
   full screen, Escape to put it back.
6. Leave full screen and take the application apart: grab the card by the strip along its top
   edge, press the middle button. The rail, the transcript and the composer become three cards
   exactly where they already were. Move one. Put them back with "Put the cards on this page
   together" in the palette -- move nothing first and you get the card you started with.
7. Save the arrangement, make another, describe it, and flick between them with Ctrl-Alt-Left
   and Ctrl-Alt-Right.
8. Open Settings from the bar: that is Lambda's own. The application's settings are a card --
   find "Settings" in the Reactor under Antimatter screens, or in the palette.
9. Break something on purpose: stop the model mid-turn, or point it at a source that is down.
   The card should go amber and say why.

To exercise the desktop without a running inference backend, run the Electron fixtures:

```sh
node scripts/smoke-lambda-motion.mjs
node scripts/smoke-hag-conversation.mjs --lambda --reload-between-turns
node scripts/smoke-preview-panel.mjs
```

These cover drag and resize geometry, undo, host navigation during full screen, the conversation
activity panel, reload with a restored conversation, and preview occlusion.
