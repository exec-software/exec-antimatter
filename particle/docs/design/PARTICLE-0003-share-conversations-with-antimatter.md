# PARTICLE-0003 — Share conversations through the Antimatter host

## Context

People move between a desktop, a terminal and paired phones during the same
conversation. Particle also needs to retain text already received when a
terminal user interrupts a reply. Concurrent edits must preserve the desktop's
transcript and the provenance of its messages.

## Decision

The primary Antimatter process owns the conversation store. Particle discovers
its loopback history service through owner-only app state. The service uses a
session bearer and checks the source of each request. Particle reads visible
conversation text for the next prompt and appends complete or interrupted turns
against the revision it read. The host refuses an append while a turn owns the
chat or when another client advanced its revision.

Particle keeps an interrupted reply on screen. If a shared write fails, it
retains the unsaved turn in the current terminal session. A paired phone sees
the same stored history through the existing remote workspace protocol.

## Tradeoffs

Shared history requires the primary desktop host. Particle can connect to a
model independently for standalone requests. Fetching a bounded visible
history provides enough context for ordinary follow-up while keeping system
instructions, local tools and private attachments in their original harness.

## Verification

Run `npm test` in the parent project for host permissions, revision conflicts,
and durable appends. Run `./scripts/build.sh` from `particle/` with its documented
NIL Framework, NIL Shell, and NIL Web paths. The terminal fixtures verify
finding existing chats, retaining a partial reply, resuming, and writing a new
chat through a disposable host.
