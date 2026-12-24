# Working in Particle

Read this before changing anything here. It is the constraints the compiler
actually imposed on this code, and the rules about where new code goes.

## Where new code goes

Particle is a program. Three kinds of thing do not belong in it:

1. **Anything generic about terminals** goes to
   [nil-shell](https://github.com/exec-software/exec-nil-framework-shell).
   Frames, keys, measurement, drawing, motion. If a paragraph you are about to
   write here does not mention a model or a conversation, it is probably
   nil-shell's.
2. **Anything generic at all** goes to `nilstd` in the NIL framework. No
   permission needed. The HTTP client Particle talks over was written for
   Particle and lives in `nil.std.net.http_client` for this reason.
3. **A missing intrinsic or stdlib function** is part of the task. Supply it in
   the framework rather than working around it here. Three things in this
   program exist because of that rule: raw terminal input, an HTTP client, and
   `escape` as a named character in Matrix.

The test is whether the thing you wrote mentions Particle. If it does not, it
goes somewhere else.

## What the compiler will not let you write

Found by writing this program. Each one cost a build.

**A name folds case, so a parameter cannot be named after its type.** `profile`
and `Profile` are the same name. The checker does not always say so: a parameter
named `profile` whose type is `Profile` type-checks, and then every member
access on it is `any`, which surfaces as "cannot interpolate value of type
'any'" somewhere else entirely. Parameters here are named for what they hold:
`chosen` for a `Profile`, `talk` for a `Session`, `composed` for a `Composing`,
`said` for a `Turn`, `screen` for a `Surface`, `drawn` for a `Frame`.

**A constant is not a paragraph.** `nilshell::ROLE-STRONG` is a constant, so
`nilshell::ROLE-STRONG with nothing` is wrong. It used to type-check, compile,
and fail at runtime with `unknown function 'particle__nilshell__ROLE_STRONG'` —
a name nobody wrote, because the call was mangled against the calling book. The
compiler now rejects it and names the value and its type, which is the one entry
in this list that has been fixed rather than worked around. If you are on an
older framework and see a symbol with two books in it, you called a constant.

**`begin block` is only valid in a `consider` arm.** A `when ... then` body is
statements until `end when`; putting `begin block` after `then` is a parse
error, and a `when` inside a `consider` arm needs the arm wrapped in one.

**`when ... then ... otherwise <another when>` does not parse.** Flatten to two
sibling `when`s.

**A call used as an operand needs parentheses.** `nil.std.text::length with s
being x is greater than 0` parses the comparison into the argument.

**`not` over a member access gives `any`.** Write `thing.flag equals false`.

**Every parameter needs its own `as <type>`.** `receives a, b as number` is
rejected.

**Reserved words that bit here:** `value`, `at`, `to`, `of`, `the`, `my`, `from`,
`remainder`, `again`, `more`, `times`, `row`, `text`. A parameter named `text`
cannot be passed by name — `nil.std.io::writeln` takes `s`.

**Spellings that are not what you expect:** `does not equal` (not `is not`),
`over` and `remainder` (not `divided by`, `modulo`), `the length of xs` (not
`length of xs`), `[]` for an empty array, `with nothing` for a call with no
arguments.

**A text literal has no escapes at all.** `"a\nb"` is four characters. Use
`quote`, `newline`, `tab` and `escape`. A `begin text` block is raw, its
terminator is a line of exactly `end text`, and nothing may follow it on that
line.

## What has to stay true

**`ask` writes plain text.** No escape sequences, no progress, no banner. It is
in pipelines.

**The surface refuses rather than draws into a pipe,** and the refusal names
`ask`.

**No model is guessed.** An empty model id is reported, never filled in from
whatever the server has loaded.

**A settings file that exists and does not parse is an error.** Falling back to
defaults is how a program talks to the wrong server while the file says
otherwise.

**The server's own error message reaches the person.** A status code on its own
is not an answer.

**Nothing is typed into a conversation that is waiting for an answer,** and
Ctrl-C while waiting keeps what arrived.

## Checking it

```sh
NIL_FRAMEWORK=... NIL_SHELL=... NIL_WEB=... ./scripts/build.sh
```

Three kinds of check, because there are three kinds of thing that can be wrong:

- `tests/pure.matrix` against `tests/pure.expected`, byte for byte: escaping,
  the request body, command parsing, the transcript's layout, and whether the
  settings template parses with the loader that will meet it.
- The wire against `tests/fake_server.py`, which answers the four shapes a real
  server answers in — declared length, chunked, a server-sent-event stream, and
  an error with a message in it — running the real binary as a person would run
  it.
- The surface on a pseudo-terminal, which is the only way to find out whether it
  draws, and the only way to observe two things a program cannot observe about
  itself: that a burst of keys arriving together is not dropped, and that the
  terminal is given back.

A change to the wire or the surface that does not change a check has probably
not been checked. The fake server is where a new answer shape goes.

## Documentation

`docs/manual.nilhtml` is the manual; `docs/manual.html` is generated from it and
is not edited. The tables in it come from `tools/make-docs.matrix`, so a command
added here and not there produces a manual that disagrees with the program —
which is the failure a generated manual exists to prevent, so add it to both.

`scripts/build.sh` is bash rather than Goblin, the house shell, because Goblin
does not run on this machine yet. When it does, that script is the first thing
to move.
