# PARTICLE-0002 — Package the terminal client on its own

## Context

Particle already has a version, a license, a Matrix entry point and a test
harness. A contributor working on terminal drawing can check the program
without building Electron, downloading a model or installing a desktop
release.

## Decision

Use the pinned external Djinn launcher in `particle/`. Keep the existing
`nil.project.nildata` for the compiler and `VERSION` for the client.
The Djinn manifest describes the source archive and dispatches the existing
build script. Keep the manual templates, checked-in manual, test server
and expected output with the program.

## Consequences

A reviewer can compare packages without running the client. The launcher
does not pin a compiler, distribute a model, change the settings file or
manage an Antimatter desktop release. Record the NIL dependencies separately
when qualifying the terminal behavior.

Follow the [Djinn guide](../djinn.md) and [release checklist](../roadmap.md).
