# ADR 0003 — Reuse chat work during streaming

- **Status:** accepted and implemented.
- **Date:** 2026-12-27
- **Supersedes:** none.

## Context

A stream changes one reply many times. Several paths repeated work whose inputs came
from unchanged chats. Particle sanitized and wrapped every turn before drawing the
visible rows. Android rebuilt the match offsets for the whole transcript whenever
an open search refreshed. Desktop rebuilt sidebar row content and mounted rows in
folded groups. The relay from desktop to paired clients built the whole chat metadata
list twice to resolve a single recipient scope.

## Decision

- Particle retains wrapped rows for settled turns. A growing reply updates the final
  turn's rows. A width change, label change, or conversation replacement invalidates
  the layout. The transcript model and wire remain the sources of truth.
- Android retains match offsets for unchanged message text and steering notes within
  one open query. It recalculates changed messages and rebuilds result order from the
  current snapshot so an edit or removal cannot leave stale highlights.
- The desktop sidebar creates rows when a section is expanded or search reveals it.
  Visible rows reuse their presentation while their chat, draft, pin, selection,
  and working status are unchanged.
- The paired-client relay projects metadata for the affected chat and passes it to
  the workspace check. Each event still checks the current workspace and project
  before reaching an eligible consumer.

## Tradeoffs

Particle keeps rendered rows in memory for the life of the layout. A resize still
reflows history. Android holds the prior result offsets for the current query and
still scans messages when the query first opens or its text changes. A folded
sidebar group pays its row creation cost when opened. The relay still performs
filesystem and project validation. Those checks reflect changes in permissions and
availability between events.

Phone-started turns still synchronously rewrite the conversation store on a 50 ms
batch timer or at the size threshold. A synthetic store of 18.9 MiB took a median
of about 78 ms per append before desktop delivery. Improving that path needs its own
crash recovery and concurrent-write tests.

## Verification

- Run `npm run test:hag-ui -- --stream-stress` for the desktop streaming fixture.
  It checks all 1,001 chunks, exact saved content, every typed character, and no
  repeat remote-turn reads. The sidebar tests check that folded imports keep their
  counts and search reveals their rows. Across three paired Electron runs, the
  median of the per-run worst frame times went from 133 ms to 83 ms. Input p95
  went from 10 ms to 8 ms at the median.
- Run `npm test` for relay routing, revision, and sidebar coverage. The synthetic
  relay benchmark used 80 workspace-bound chats and 2,000 frames. Median routing
  plus journaling time went from 434 ms to 88 ms.
- Run `./gradlew :app:testDebugUnitTest :app:lintDebug` from `android/`. On a desktop
  JVM, replaying 64 updates to 3.6 million characters took 582 ms with a fresh search
  index per update and 10 ms with reuse. These timings measure the search code.
- Run `./scripts/build.sh` from `particle/` with the NIL paths described in its
  README. The build resolves `build/bin/nilcompiler` and `nilstd/src` under
  `NIL_FRAMEWORK`, terminal sources under `NIL_SHELL/src`, and documentation
  sources under the optional `NIL_WEB/src`. The pure fixtures verify invalidation after resize, replacement, and
  model-label changes. An isolated 240-message PTY fixture measured idle typing at
  1,621 → 39 ms and streamed-chunk display at 901 → 117 ms, using median latency.
  The synthetic history bridge verified that the complete reply was saved.
