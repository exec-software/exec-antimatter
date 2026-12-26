# Seed

**For whoever picks this up next -- most likely an agent with none of the conversation that
produced it.** This is the why. The code says what; the design notes in `lambda/docs/` say why
for each piece; this says why at all, and how the pieces relate.

Written 2026-12-22. If it disagrees with the code, the code is probably right about details and
this is probably right about intent. Fix whichever is wrong.

---

## 1. What is actually being built

Three things, each the proving ground for the next.

**Antimatter** is a working Electron application -- an AI chat client with model management,
plugins, tools, agents. It exists, it is used daily, it is what this repository is.

**Lambda** is a new interface for Antimatter, living in `lambda/`. It was called Hazmat until
2026-12-22. It is not a reskin: it replaces the idea of a window with a surface of cards that can
be arranged, snapped, staged and -- as of now -- wired together. Antimatter is the host; Lambda
is the surface. `renderer/src/App.tsx` mounts `<LambdaShell />` instead of its own chrome when
`surface === 'lambda'`, keeping every provider and all state, which is why real chat runs inside
Lambda cards today.

**Anomalous** is an operating system. Lambda is its desktop layer, prototyped here because
Antimatter is a real application with real users and real failure modes, and a desktop paradigm
that cannot host one is not worth shipping. **Antimatter is the proof of concept for the OS.**
That sentence explains most of the decisions below: when a choice is between what is convenient
for Antimatter and what is right for an OS, the OS wins, and Antimatter absorbs the cost.

There is also **Antimatter Next**: a near-identical clone written in the NIL languages, so it can
run natively once the ELF ABI is finished. This version is allowed to use NIL too -- that is why
there is a Matrix atom that compiles and runs Matrix programs (`src/main/matrix.ts`).

---

## 2. The ideas, in the order they make sense

### 2.1 The vocabulary is a design philosophy, not a naming scheme

Said explicitly by the user, and it constrains proposals rather than decorating them:

- **Atom** -- indivisible. If it splits into two useful pieces it was two atoms.
- **Molecule** -- atoms *bonded*. A snapped cluster is a molecule.
- **Lattice** -- a regular structure with positions and order. The document.
- **Reactor** -- where atoms come from.
- **Valence** -- what may bond with what. Snaplogic: a permission question before a visual one.

The discipline runs both ways. If a proposal cannot be said in these terms, the proposal is
probably wrong. And nothing joins the vocabulary because it sounds good -- no ions, no electron
shells.

### 2.2 One control, two users

> A control designed for a person *or* a program should be compressed into one thing both can
> use. (LAM-0003)

This is the single most load-bearing idea in the codebase. On Anomalous the agent is a
first-class user of the system, not an add-on with a scripting API. Every place where a person
can see something and an agent cannot is a bug -- that asymmetry is exactly what made Vite's
build failures invisible to an agent while being perfectly obvious on the user's screen, and it
is why the journal, the harness and the instruments all read the same records.

### 2.3 Free mode is the substrate

The default is the free desktop: cards where you put them. Snapping, docking, tiles, splits,
fences and the stage are **extensions inside free mode**, not alternatives to it. The code used
to be misreadable here -- the cell kinds looked like four peers -- and as of LAM-0009 it is not:
the root of the shipped arrangement is a field, and Antimatter is one card on it.

**Today's Antimatter is that card full screen.** The rail, the transcript and the composer live
inside it either way, which is why full screen carries them along and why Escape does not take
the application apart. The familiar interface is `stage` pointing at one card -- the same
mechanism that full-screens anything else. This is the structural claim the rest depends on; if
it ever reverts to a split at the root, the desktop has gone back to being a mode.

Two questions that look like one: *what does the surface default to* (nothing -- a blank
desktop, `defaultLattice`) and *what is on screen when I open Antimatter* (the kit assembled,
`shippedLattice`). A package answers the second. Only the platform answers the first.

Chrome is pieces too. The menu bar, the command palette, the launcher, the arrangements overview
and Settings are all atoms, each with a **pin** in its overlay header; place one on the desktop and its overlay counterpart steps aside.
**Open the "Desk" arrangement to see the whole claim at once**: the same Antimatter, as six free
cards -- rail, transcript, composer, bar, clock, palette -- with no code that the shipped
arrangement does not also use. If taking the application apart ever needs new code, the pieces
were never pieces. The rule that fell out: **what a placeable control carries that belongs to the
window cannot go with it** -- window buttons on a card you could drag away or delete are worse
than none, so they return to the corner on their own.

### 2.4 Applications do not exist

The Lego kit is the user's own framing and the clearest one. You buy a kit that builds a flower.
Follow the instructions, get the flower -- which is what most people want, and is nothing to
apologise for. But **the pieces are the product**: they come apart, and a section wires into
another kit entirely.

So a package ships *functionality blocks* (verbs: `export model with texture`) and *prewired
arrangements* (the instructions). A block need not have a view at all, because the thing most
likely to call it is not a person. Two supporting analogies: a DAW and its plugins (no VST ships
its own window manager); SnapLogic (a library of functionality that can be connected).

### 2.5 Programs are shape expansions, and packages ship knowledge

Data for a model is groupings -- shapes -- not individual values. A program, being a sealed
executable with a boundary, is a strange object against that. So a program is better understood
as a *shape expansion*: it extends what can be said once installed.

Which means a package ships a **Pensieve database of definitions** alongside its code: what its
shapes are, what its verbs mean, what its words mean in its own domain. Nobody expects a model to
have trained on a package that did not exist at its cutoff -- that is the ordinary case, since
the point of installing something is that it is new. Installing a package *expands* the agent
driving it, post-cutoff, with no retraining. This knowledge cannot live in the model, because the
model shipped first.

### 2.5a Data is shapes, and the system is a harness

The size of the change, stated plainly: this is a C-to-Haskell shift, not a refactor. The unit
of thought stops being the program -- a fixed executable with an entry point, a window it owns
and a boundary nobody crosses -- and becomes the shape.

So the system is not a place programs live. It is a **harness**. Programs expose functionality
(*export this through that*), what sits behind an export is a node, and nodes connect to other
nodes the way Blueprints and Scratch blocks do. A virtual desktop is a **testbench**: somewhere
a workflow is assembled out of whole program molecules or out of single pieces pulled from other
applications.

Data stops being something we organise. Organising it -- folders, formats, import, export, "save
as" -- was always the overhead of a person being the only thing that could tell what a pile of
bytes was. With AI as a co-partner rather than a feature inside one of the windows, that is a
human coping strategy, not infrastructure. **Data is shapes**, and people are already learning to
see them that way after two years of asking for outcomes instead of operating tools.

The apple is the whole of it. Not the list of what an apple is made of, but: what *is* an apple,
what does an apple *give* me, how do I *use* this apple somewhere else. Nothing in those three
questions is about the file it arrived in or the application that wrote it.

And it is the security model, not just the metaphor. Once functionality moves between programs
the boundary that used to be the process is gone, so the check moves to the edge: every
connection is a transaction, authenticated and authorised the whole way down through the kernel.
A permission chain checked at every link is what lets a kit be taken apart safely; a wall round
a program is what makes taking it apart impossible.

**An entry is a dynamic unit.** Drag it and you get the whole program in its default view. Open
it and you get what it exposes, piece by piece, with its layouts beside them -- the developer's
shipped layouts, tagged and often already wired, and your own saved under the same entry. Which
forces the ordering: the default view of a package is its **pieces**, and the assembled
application is a layout you can take. A kit whose default is the glued-together model is not a
kit.

Long version: [LAM-0011](lambda/docs/LAM-0011-programs-are-shapes.md).

### 2.6 One pool, tagged

Anomalous has no protected directories because it has no meaningful directories. Every file is a
base file at the root; a manager tags them; browsing is searching the pool. Hidden and system
files are tags that get acted on. Specified in `lambda/sdk/storage.ts`.

Consequence for the interface: **the root page is the only location**, not the main one. All
context comes from it.

### 2.7 Permission belongs in the system, not in the model

The user's argument, close to verbatim, because it is the reason the permission code looks the
way it does:

> The solution to preventing hacking isn't to put guard rails on models, it's to physically
> enforce it at software control level. A model doesn't need to block all of reverse engineering
> and cyber security if the context for the request is physically there.

So an agent should be able to read registers like a reverse engineer when the *system* can see
that the context is a game the user is debugging on their own machine. The policy answers from
**facts** -- whose process, who is asking, is anyone watching -- never from judgements about
intent. `attended` carries most of the policy: an agent somebody is watching may do far more than
one running alone.

A corollary found while building: a caller that does not say who it is gets the **least**
authority (`UNNAMED` in `lambda/core/control.ts`). Defaulting to the person would be privilege
escalation by omission.

### 2.8 Hot reload is functionality, not a feature

Everything must be swappable while running -- from one label up to an entire desktop -- because
on Anomalous agents run at kernel level and generate interfaces on the fly. The user's own
example: working on a prompt beside a 3D scene while the model hot-reloads the views.

Vite's HMR was "a throw-together patch, which is why we outlived it". The requirements that came
out of that: a failed swap must be **visible to an agent**, must **recover**, and when no agent is
watching must reach the **impulse loop** so the system responds on its own.

### 2.9 Antimatter is itself a harness

The user: *"you should have the same level of control or deeper I would have as a user at a
keyboard. Anything I can do, you should also be able to do."* Hence `window.lambda` -- inspect,
apply, ledger, health, reloads, notices, journal, revert -- all honouring the same permission
chain a person goes through.

---

## 3. Where things are

```
lambda/core/      pure model: no React, no DOM. Antimatter Next reads this.
  lattice.ts      the document: cells, molecules, placements, stage, bonds
  operations.ts   every change, as data. applyOperation is the one path.
  atom.ts         atom specs, props, search
  control.ts      consequence classification + the apply path (policy -> validity -> apply)
  policy.ts       actors, consequences, verdicts, grants, ledger
  attention.ts    notice levels, escalation, what is homeless
  wiring.ts       ports, bonds, compatibility, cycles
  journal.ts      the cross-domain record
  fences.ts       a region that keeps its own order: sort, group, headings
  packages.ts     what is installed: kits, their pieces, their shipped arrangements
  presets.ts      shipped arrangements (antimatterLattice() is the parity one)
lambda/ui/        React. Components-only modules are separate from registration modules,
                  because a module exporting both is refused Fast Refresh.
  LambdaShell.tsx the surface: bar, layers, inlays, harness installation
  Cells.tsx       cells, molecules, cards, dragging, attention
  registry.tsx    atom registry with generations, revert, last-registration-wins
  harness.ts      window.lambda
  journal.ts      live journal + console mirroring
  Instruments.tsx the developer panel
  Wiring.tsx      the wiring layer
  flow.ts         what actually moves along a bond (push, last-value-held)
  Launcher.tsx    the catalogue: packages, their arrangements, their pieces
  installed.ts    Antimatter declaring itself as a package
lambda/sdk/       specification-only TypeScript. The OS's APIs, pseudo-coded here so the
                  logic is worked out before anything implements it.
lambda/docs/      LAM-0000..0012. Read LAM-0000 first (scope markers), then LAM-0011
                  for what a program is here and why the system is a harness.
src/main/matrix.ts  compiles and runs Matrix programs via the NIL SDK
```

NIL toolchain: `/home/nathan/Desktop/exec-nil-framework/sdk`, `nilcompiler -o out in.matrix`
produces a **self-contained executable**.

---

## 4. House rules

- `npx tsc -b` (never `-p`).
- `node scripts/test.mjs` (not `node --test`; there is no `tsx`).
- **One standing failure**: `dirty release rehearsal refuses before installing dependencies...`.
  Everything else passing means clean.
- Commit messages via `git commit -F` (backticks in `-m` get run by zsh).
- Push straight to master, often.
- `npm run develop` runs a **second Antimatter** with its own profile
  (`ANTIMATTER_INSTANCE=sandbox`, port 5174), so the repo can be worked on without restarting the
  instance an agent is using. Both hold their own single-instance lock; neither can take the
  other's.
- Verify live, not just by reading: the app runs under CDP on port 9222 via
  `/tmp/claude-1000/s/738618599751/scratchpad/cdp/launch.sh`, driven by `drive.mjs`
  (verbs: eval, evalfile, click, sleep, screenshot).

**The failure mode to watch for**, from the user's memory and seen repeatedly here: building a
mechanism, testing it, and never connecting it. Grep for the thing's own name before believing it
works. Twice in this session a feature was complete, compiled and had passing tests while being
reachable from nowhere.

---

## 5. State as of this writing

Working and verified live: the Lambda surface hosting real Antimatter chat; cards with a
3px-inset frame and fading corner marks; settings and arrangements as desktop inlays; hot swap
through the registry with animation and a ledger; the Matrix atom; the harness; card attention
(amber/red/flashing) with corner toasts; the wiring core with ports, bonds and cycle refusal.

Also working and verified live since: developer mode and the instruments (journal, code,
permission, document) reachable from the bar and from `window.lambda`; the wiring layer with
ports on the shipped chat atoms, a connection dragged and drawn; values actually flowing along a
bond -- a clock wired into a note, the note showing the time and keeping up; and the launcher,
which lists Antimatter as a package with its arrangements and its pieces, plus every atom no
package has claimed yet.

Since then: transport between desktops (Send/Receive blocks), fences (a region with a rule it
maintains, roll-up, and the clear-the-surface gesture), the theme specification, the development
splash with its old-UI/new-UI switch, and `npm run develop`.

Since then, the parity pass, which is written up properly in
[LAM-0010](lambda/docs/LAM-0010-parity.md): everything the application can do is now reachable
from Lambda. The conversation list searches, pins, groups and files; the application's own
project tree is a card beside it; the transcript offers all five readings; the conversation area
carries the runs panel, the subagent sheet, connected chats, diagnostics and the debug overlay;
the sixteen screens are cards, with the core floating over the editor; plugin actions are
commands and whatever a plugin draws itself is a card; and the host's own dialogs -- first-run
setup, delete confirmation, recovery -- render under both shells.

Three things were left out on purpose and are listed as such: the docked prompt, the tool-window
dock, and the legacy window chrome, each replaced rather than missing.

Of the earlier open list: the palette is a pinnable card, the hotkeys exist and are configurable
in settings, and arrangements have the album-scroll chord with a description under each saved
view. Still open: the reaction dock sliding from any side and merging into the bar; the theme
specification's density and frame tokens, which exist only as a specification; and multiple
docked full-screen applications, which the user named as an open problem rather than a task.

**Where this ships: Antimatter Next.** Lambda becomes the default interface in Antimatter
Next, and stays opt-in in Antimatter. Mechanically that is one line -- `chosenShell()` in
`renderer/src/main.tsx` treats an unset flag as legacy, and Next treats it as Lambda -- but the
edition does not exist yet, so the line has nowhere to be gated and the flag still ships off.

The splash stays. It began as development scaffolding and earned its place: it is the one
screen that does not depend on either interface working, which is what makes reverting possible
when the new one is too broken to show its own settings. In development it asks and remembers;
elsewhere it is the same screen without the question, which is also the honest answer to a
launch that takes a second and a half. **The default is whatever was chosen there.** Nothing
overrides a remembered choice -- not a build, not an edition -- because a choice that does not
stick is worse than no choice.

**What the migration still needs, as distinct from parity.** `App.tsx` is 2908 lines of which
only about 140 are either shell -- the rest is shared -- so retiring the legacy branch is cheap,
but nothing has been retired yet and both are maintained. Until one is retired, the seam has
tests (`test/lambda-contract.test.ts`) that read both shells' source and fail when a field is
declared and never filled, when the host hands over something the surface cannot see, or when a
piece of the conversation is rendered in one shell and not the other -- the three ways the two
drifted before, each of which failed nothing at the time.

Known rough edges: the stud positions in a docked arrangement are tight even with the six-pixel
stand-off, because two cards genuinely share a boundary; the Matrix atom runs a compiler and its
output with only a timeout and a temp directory between it and the machine, which is a stopgap
and not a sandbox; and `window.lambda.atoms()` does not report ports, though the specs carry
them.
