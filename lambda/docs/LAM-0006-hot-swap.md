# LAM-0006: Replacing things while they run

> **Scope: universal, and foundational.** Working in this build; specified for Anomalous in
> [`lambda/sdk/reload.ts`](../sdk/reload.ts). See [LAM-0000](LAM-0000-scope.md).

## Why this is a system feature

On a normal desktop, hot reloading is a development convenience. A programmer runs a dev server,
saves a file, and sees the change without restarting. It belongs to the tooling, it is switched
off in the shipped product, and nobody minds much when it drops to a full page reload.

On Anomalous it is none of those things, because an **agent runs below the applications**. You
describe a view and it is there; you say "not like that" and it is different. In a 3D scene you
work on a prompt beside the viewport and the views are rewritten while you watch. The interface
is being generated as the system runs, which means **replacing running code is the normal mode of
operation, not a development affordance**. There is no "after development" for a system whose
interface is written on demand.

That changes what the mechanism has to guarantee, and the difference is not subtle:

- It cannot live in the build tooling, because at the moment it matters there is no build.
- It cannot reload the page, because the page is the session.
- It has to survive bad code, because code written on demand is wrong on the way to being right.
  **The normal case is that a version throws and the next one does not.**

A system that handles those three is a system you can develop on, be served by, and watch work.
One that handles the first two is a nice dev server.

## What swaps, and what must not

The distinction the whole design rests on: **the arrangement is not the code.**

| Swaps | Survives untouched |
| --- | --- |
| An atom's implementation | Its place, size, props, and neighbours |
| The theme, and any treatment in it | Which cards are on the page, and what is in them |
| Whole packages of modules (Anomalous) | The lattice, the stage, the open conversation |

A swap that resets the page has not replaced anything -- it has restarted, and dressed it up. The
test for this mechanism is not "does the new code run" but "did anything else change". A running
game keeps running. A streaming reply keeps streaming. A half-typed message is still half-typed.

## The seam

**Everything swappable goes through the registry.** An id bound to an implementation, and nothing
holding a direct reference to the implementation itself. That single indirection is what makes a
swap possible at all, and it is ours rather than the bundler's, which is what makes it portable
to a system with no bundler.

Three properties make it work, and all three were missing until they were needed:

1. **Last registration wins.** Re-binding an id replaces it rather than throwing. Registering an
   atom twice is not an error; it is the mechanism.
2. **The registry is observable.** Every card that draws an atom subscribes, so a re-bind reaches
   the page. Without this a swap took effect only when something unrelated caused a repaint --
   the code was replaced and nobody saw it, which is the worst of both outcomes.
3. **Each atom's generation is part of its error boundary's reset key.** This is the one that
   matters for generated code. With a constant key, an atom that threw once stayed broken until
   the page was reloaded -- so the loop "model writes code, code throws, model fixes code" could
   not close without the reload that is forbidden. New code gets a fresh chance to run, every
   time, automatically.

A failed swap keeps the running implementation and says so. The surface never ends up with
nothing drawn because something new did not work.

## Components and registration must live in separate modules

Learned the hard way, and it is a rule rather than a tidying preference.

React's Fast Refresh will only replace a module **whose every export is a component**. A module
that exports a component *and* a registration function is refused, and the refusal is not local:
it invalidates up to whichever module imported it, and that one reloads instead. In this tree the
importer was the shell, so one edit to one atom reloaded the entire surface. The diagnosis is in
the dev server's own log and easy to miss:

```
hmr invalidate … Could not Fast Refresh ("registerNativeAtoms" export is incompatible)
```

So:

- `lambda/ui/atoms/*.tsx` -- **components only**. Every export is a component. These get true Fast
  Refresh, which preserves state: edit one and the card redraws with its scroll, its text and its
  ticking clock intact.
- `lambda/ui/atoms.tsx` -- **registration only**, declaring no components at all. This is the
  module every atom passes through, so it is the last one that should need a reload to change.

The same rule will apply to anything an application contributes on Anomalous, and the SDK states
it rather than leaving people to find it in a log.

## What is verified

Driven against the running application, with a value planted on `window` as the reload detector
-- if the page reloads, the marker is gone:

| Step | Result |
| --- | --- |
| Edit a live atom's text | Card showed the new text; marker survived |
| Swap in code that throws | Card alone showed "could not load"; the rest of the page, and the marker, survived |
| Fix the code | Card recovered and resumed ticking; marker still survived |

No reload at any point in that cycle, which is the cycle generated code actually follows.

## What this build does not do yet

The transport here is Vite's, and that is the uninteresting half -- it is a development server,
it will not exist on Anomalous, and the narrow window onto it is deliberately one declaration in
`renderer/src/env.d.ts`.

The part that is missing is **code that arrives at runtime**: a module compiled from source the
system was handed, rather than one the bundler already knew about. The registry does not care
where an implementation came from, so the seam is ready; what is absent is the loader and, much
more importantly, the answer to what an agent-written module is allowed to do when it gets there.
That is a permission question before it is a loading question, and it belongs with the rest of
them in [LAM-0004](LAM-0004-packages.md) and `lambda/sdk/permission.ts`.
