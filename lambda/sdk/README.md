# The system kit

> **Scope: desktop.** Specification only. Nothing here is implemented, imported or called, and
> nothing in Antimatter depends on it. See [LAM-0000](../docs/LAM-0000-scope.md).

This is the API Anomalous will offer to people writing for it, written while the ideas are being
worked out rather than reconstructed afterwards from an application that happens to exist.

## Why it is here and not in the operating system

Antimatter is the proof of concept for the OS. The thinking is happening here, against something
real that somebody uses daily, and the expensive thing to lose is not the code -- it is the
reasoning: why a module declares rather than draws, why permission has five links and not one,
why a card does not get to style itself. Code written for Antimatter answers those questions
implicitly and privately. These files answer them out loud.

So: the hard part, written down, with the reasoning attached, before anybody has to make it work.

## Why it is TypeScript declarations

Because they are read by everyone involved, they are checked by a compiler for internal
consistency, and they describe shape rather than implementation. They compile to nothing, which is
the point -- a specification that can be verified without being executed.

This is **not** a commitment to TypeScript as the SDK's language. Anomalous runs NIL applications
and the ABI is the real contract. Treat these as an IDL with a familiar syntax: read the types and
the reasoning, not the syntax.

## What Antimatter's equivalents are

Antimatter is a host ([LAM-0004](../docs/LAM-0004-packages.md)), so it has the same surfaces in
smaller form, and they are where each of these gets prototyped:

| Here | In Antimatter today |
| --- | --- |
| `module.ts` -- what a package declares | the plugin API, `renderer/src/plugins/types.ts` |
| `surface.ts` -- what a module may do to the page | `lambda/core/operations.ts` |
| `packages` (in `module.ts`) -- the kit and its pieces | `lambda/core/packages.ts`, the launcher |
| `theme.ts` -- how everything is drawn | `lambda/ui/theme.css` and the frame |
| `permission.ts` -- what is allowed to flow | `lambda/core/policy.ts` and `control.ts` |
| `compose.ts` -- how modules connect | `lambda/core/wiring.ts` and the wiring layer |
| `reload.ts` -- replacing code while it runs | `lambda/ui/registry.tsx`, `hot.ts`, `reloads.ts` |
| `storage.ts` -- one pool, tagged | nothing yet, and that is the gap |

The rule when these disagree: **this folder is the intent and Antimatter is the experiment.** If
the experiment found something better, change the specification and say why in the commit. If the
experiment merely found something easier, the specification wins.
