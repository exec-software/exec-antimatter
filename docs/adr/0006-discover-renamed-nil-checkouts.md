# ADR 0006 — Discover renamed NIL Framework checkouts

## Context

The framework's canonical GitHub repository is now `exec-nilf`. A fresh clone
uses that directory name by default. Existing installations often use
`exec-nil-framework`, and the split source units preserve the flat SDK layout.

## Decision

Code's toolchain resolver and the Matrix runner accept both checkout names in
their existing search locations. Configured SDK paths retain precedence. At a
given search location the original checkout name comes first so creating a
second checkout does not switch an existing session's tools.

## Tradeoffs

Discovery still relies on installed SDK executables. It does not build the
framework or select revisions. People who maintain multiple toolchains can
choose an explicit SDK folder.

## Verification

Run `npm test` for fixtures that cover discovery of a fresh `exec-nilf/sdk`,
existing checkout precedence, explicit SDK selection, and selection of a
coherent tool family.
