# PARTICLE-0004 · Find renamed NIL checkouts

## Context

The NIL repositories use the `exec-nilf` names. Existing workspaces retain
their checkout paths, and the framework mounts its independently versioned
source units at their existing paths. Particle needs a compiler and the
matching standard library even when those workspaces use different names.

## Decision

Use explicit paths from `NIL_FRAMEWORK`, `NIL_SHELL`, and `NIL_WEB` when
provided. For automatic discovery, use a usable sibling under its previous
name first, then look under its current name. Accept a built framework
checkout or a flat SDK for `NIL_FRAMEWORK`. Resolve the compiler and standard
library from the same build or SDK.

In the `resume` command, bind the chat title carried by the successful
history response to match the result variant's payload.

## Tradeoffs

Existing users can keep their current installations. If both sibling layouts
are present, set the relevant variables to select a specific installation.
The framework checkout still needs its pinned source units initialized.
Djinn uses the same build script and checked-in package inputs.

## Verification

Run `sh scripts/djinn.sh test` with the renamed sibling directories or with
explicit paths to an installed SDK and the shell and web checkouts. The test
action builds Particle, exercises the real terminal and loopback provider,
and regenerates the manual when nil-web is available.
