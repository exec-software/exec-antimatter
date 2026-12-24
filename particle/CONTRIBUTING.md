# Contributing to Particle

Start with [AGENTS.md](AGENTS.md). It holds the constraints the Matrix compiler
imposes on this code and the rules about where new code goes, and both will save
you a build.

## Building and checking

```sh
NIL_FRAMEWORK=../../exec-nil-framework \
NIL_SHELL=../../exec-nil-framework-shell \
NIL_WEB=../../exec-nil-framework-web \
  ./scripts/build.sh
```

`--build-only` skips the checks and the manual. Everything else runs all three
kinds of check and regenerates `docs/manual.html`.

## What a change needs

**A check that would have failed before it.** The three kinds are described in
AGENTS.md. A new answer shape from a server goes in `tests/fake_server.py`; a new
key or layout rule goes in the pseudo-terminal check; anything that is a function
of its arguments goes in `tests/pure.matrix`.

**A reason in the code, not a description of it.** The comments here say why a
decision was made, because what the code does is already written down in the
code. A comment that restates a line is noise; a comment that says why the line
is not the obvious alternative is the thing a reader needs.

**The honest status.** If something is wired up but not reachable, say so in the
README's table rather than listing it as working. "Supported in code" is not
"present in the running system", and a table that blurs the two is worse than no
table.

## What belongs somewhere else

If what you are writing does not mention a model or a conversation, it is
probably nil-shell's or nilstd's. AGENTS.md has the test. A patch that adds a
generic terminal utility here will be asked to move it.

## Prose

Sentence case in headings. Plain words over product words. No exclamation marks
in anything a person reads while something has gone wrong, which is most of
Particle's strings.
